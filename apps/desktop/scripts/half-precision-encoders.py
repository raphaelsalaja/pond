"""Makes src/main/core/embedding-model/graphs from the pinned EmbeddingGemma encoders. Run it again when their revision changes.

    uv run --no-project --with onnx==1.24.0 python scripts/half-precision-encoders.py <folder with the .onnx files>

The graphs calculate in half precision, which takes the GPU less time and memory. They read the same
.onnx_data files as the originals and convert each weight while the model opens, so there is nothing
more to download.
"""

import gzip
import sys
from pathlib import Path

import numpy as np
import onnx
from onnx import TensorProto, helper, numpy_helper

SOURCE = Path(sys.argv[1])
TARGET = Path(__file__).parent.parent / "src/main/core/embedding-model/graphs"
FLOAT, HALF = TensorProto.FLOAT, TensorProto.FLOAT16


def cast(source, target, to, name=None):
    return helper.make_node("Cast", [source], [target], name=name or target, to=to)


def halved(tensor, name):
    values = numpy_helper.to_array(tensor)
    # Masks use numbers half precision has no room for.
    if np.abs(values).max(initial=0) > 6e4:
        values = np.clip(values.astype(np.float64), -1e4, 1e4)
    return numpy_helper.from_array(np.asarray(values, np.float16), name)


def half_precision(model):
    graph = model.graph
    before, after = [], []
    for tensor in graph.initializer:
        if tensor.data_type != FLOAT:
            continue
        name = tensor.name
        if tensor.data_location == TensorProto.EXTERNAL:
            tensor.name = f"{name}/32"
            before.append(cast(tensor.name, name, HALF, f"{name}/16"))
        else:
            tensor.CopyFrom(halved(tensor, name))

    for node in graph.node:
        for attribute in node.attribute:
            if node.op_type == "Cast" and attribute.name == "to" and attribute.i == FLOAT:
                attribute.i = HALF
            if attribute.type == onnx.AttributeProto.TENSOR and attribute.t.data_type == FLOAT:
                attribute.t.CopyFrom(halved(attribute.t, attribute.t.name))

    # What goes in and comes out stays in full precision.
    def rename(name):
        for node in graph.node:
            for names in (node.input, node.output):
                for index, value in enumerate(names):
                    if value == name:
                        names[index] = f"{name}/16"

    for value in graph.input:
        if value.type.tensor_type.elem_type == FLOAT:
            before.append(cast(value.name, f"{value.name}/16", HALF))
            rename(value.name)
    for value in graph.output:
        if value.type.tensor_type.elem_type == FLOAT:
            rename(value.name)
            after.append(cast(f"{value.name}/16", value.name, FLOAT, f"{value.name}/32"))

    nodes = [*before, *graph.node, *after]
    del graph.node[:]
    graph.node.extend(nodes)
    del graph.value_info[:]
    return model


for encoder in ("vision_encoder", "audio_encoder"):
    model = onnx.load(SOURCE / f"{encoder}_q4.onnx", load_external_data=False)
    graph = half_precision(model).SerializeToString()
    TARGET.mkdir(exist_ok=True)
    (TARGET / f"{encoder}.onnx.gz").write_bytes(gzip.compress(graph, 9, mtime=0))
