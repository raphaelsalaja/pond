//! Throwaway GPUI window for #1041: a Pond Library's uniform grid, read-only.
//!
//! It reads Saves from the Library's index database and draws each card from the
//! thumbnail files already on disk. Nothing is written: the database opens
//! read-only and decoded thumbnails live only in memory.
//!
//! With `--bench`, it also reads commands on stdin so `run.mjs` can drive the same
//! scroll path it drives in Electron:
//!
//! - `scroll <px per second> <seconds>`: scroll down for that long, then back up,
//!   and print `SCROLLED {json}` with every frame interval.
//! - `cpu`: print `CPU <ms>`, this process's user + system time so far.
//! - `quit`: exit.

// objc 0.2's msg_send! checks a cfg newer compilers do not know.
#![allow(unexpected_cfgs)]

use gpui::{
    div, img, point, prelude::*, px, rgb, size, uniform_list, App, Application, Bounds, ClickEvent,
    Context, MouseButton, ObjectFit, RenderImage, SharedString, TitlebarOptions,
    UniformListScrollHandle, Window, WindowBounds, WindowKind, WindowOptions,
};
use rusqlite::{Connection, OpenFlags};
use serde::Deserialize;
use std::{
    collections::{HashMap, HashSet},
    ops::Range,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicUsize, Ordering},
        mpsc, Arc,
    },
    time::{Duration, Instant},
};

/// Pond's default zoom: the smallest card side, in points.
const ZOOM: f32 = 130.0;
/// Gap between cards and around the grid, in points.
const GAP: f32 = 8.0;
const PAD: f32 = 16.0;
/// Pond's sidebar and inspector widths at a 1440-point window, so the grid gets the same width and card count.
const SIDEBAR: f32 = 352.0;
const INSPECTOR: f32 = 329.0;
/// Title and date under each card.
const CAPTION: f32 = 44.0;
/// Decoded thumbnails kept in memory (and in the GPU atlas) before the least recently drawn are dropped.
const BUDGET_BYTES: usize = 128 * 1024 * 1024;
/// Thumbnail decodes in flight at once.
const MAX_IN_FLIGHT: usize = 16;
/// A queued decode for a card more than this many rows outside the viewport is skipped.
const ROW_MARGIN: usize = 4;

#[derive(Deserialize)]
struct SaveFile {
    kind: String,
    path: String,
}

struct Save {
    id: String,
    title: SharedString,
    date: SharedString,
    badge: SharedString,
    /// Pond's own thumbnail sidecar, then the cover file, inside the Save's folder.
    sidecar: Option<PathBuf>,
    cover: Option<PathBuf>,
}

struct Args {
    index: PathBuf,
    items: PathBuf,
    thumbs: Option<PathBuf>,
    bench: bool,
    overlay: bool,
    x: f32,
    y: f32,
}

fn parse_args() -> Args {
    let mut index = None;
    let mut items = None;
    let mut thumbs = None;
    let mut bench = false;
    let mut overlay = false;
    let mut x = 80.0;
    let mut y = 60.0;
    for arg in std::env::args().skip(1) {
        let (key, value) = arg.split_once('=').unwrap_or((arg.as_str(), ""));
        match key {
            "--index" => index = Some(PathBuf::from(value)),
            "--items" => items = Some(PathBuf::from(value)),
            "--thumbs" => thumbs = Some(PathBuf::from(value)),
            "--bench" => bench = true,
            "--overlay" => overlay = true,
            "--x" => x = value.parse().unwrap_or(x),
            "--y" => y = value.parse().unwrap_or(y),
            _ => {
                eprintln!("gpui-grid: unknown argument {arg}");
                std::process::exit(2);
            }
        }
    }
    let (Some(index), Some(items)) = (index, items) else {
        eprintln!("usage: gpui-grid --index=<library index .db> --items=<Library>/items [--thumbs=<thumbnail cache>] [--bench]");
        std::process::exit(2);
    };
    Args {
        index,
        items,
        thumbs,
        bench,
        overlay,
        x,
        y,
    }
}

/// The Library's Saves in Pond's default order (newest saved first), from a read-only connection.
fn load_saves(index: &Path, items: &Path) -> rusqlite::Result<Vec<Save>> {
    let db = Connection::open_with_flags(
        index,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )?;
    let mut statement = db.prepare(
        "SELECT id, coalesce(title, ''), files, cover_index, saved_at FROM saves
         WHERE deleted_at IS NULL AND status = 'complete'
         ORDER BY saved_at DESC, id DESC",
    )?;
    let rows = statement.query_map([], |row| {
        let id: String = row.get(0)?;
        let title: String = row.get(1)?;
        let files: String = row.get(2)?;
        let cover_index: i64 = row.get(3)?;
        let saved_at: i64 = row.get(4)?;
        Ok((id, title, files, cover_index, saved_at))
    })?;
    let mut saves = Vec::new();
    for row in rows {
        let (id, title, files, cover_index, saved_at) = row?;
        let files: Vec<SaveFile> = serde_json::from_str(&files).unwrap_or_default();
        let folder = items.join(format!("{id}.info"));
        let sidecar = files
            .iter()
            .find(|file| file.kind == "thumbnail")
            .map(|file| folder.join(&file.path));
        let media: Vec<&SaveFile> = files
            .iter()
            .filter(|file| file.kind != "thumbnail")
            .collect();
        let cover = media
            .get(usize::try_from(cover_index).unwrap_or(0))
            .or(media.first())
            .map(|file| folder.join(&file.path));
        let badge = cover
            .as_ref()
            .and_then(|path| path.extension())
            .map(|ext| ext.to_string_lossy().to_uppercase())
            .unwrap_or_default();
        saves.push(Save {
            id,
            title: title.into(),
            date: local_date(saved_at).into(),
            badge: badge.into(),
            sidecar,
            cover,
        });
    }
    Ok(saves)
}

/// `2026/12/08 23:50` in local time, as Pond's grid shows the saved date.
fn local_date(ms: i64) -> String {
    let seconds = (ms / 1000) as libc::time_t;
    let mut tm = std::mem::MaybeUninit::<libc::tm>::zeroed();
    // SAFETY: localtime_r fills the struct it is given.
    let tm = unsafe {
        libc::localtime_r(&seconds, tm.as_mut_ptr());
        tm.assume_init()
    };
    format!(
        "{}/{:02}/{:02} {:02}:{:02}",
        tm.tm_year + 1900,
        tm.tm_mon + 1,
        tm.tm_mday,
        tm.tm_hour,
        tm.tm_min
    )
}

/// Pond's card-sized thumbnails, made by the Electron app on first view, live under
/// `<thumbs>/<save id>/<hash>.webp`. Take the smallest one at least `want` pixels wide.
fn cached_thumbnail(thumbs: &Path, id: &str, want: u32) -> Option<PathBuf> {
    let dir = thumbs.join(id.replace(
        |c: char| !c.is_ascii_alphanumeric() && c != '_' && c != '-',
        "_",
    ));
    let mut best: Option<(u32, PathBuf)> = None;
    let mut largest: Option<(u32, PathBuf)> = None;
    for entry in std::fs::read_dir(dir).ok()?.flatten() {
        let path = entry.path();
        if path.extension().is_none_or(|ext| ext != "webp") {
            continue;
        }
        let Ok((width, height)) = image::image_dimensions(&path) else {
            continue;
        };
        let side = width.max(height);
        if side >= want && best.as_ref().is_none_or(|(b, _)| side < *b) {
            best = Some((side, path.clone()));
        }
        if largest.as_ref().is_none_or(|(l, _)| side > *l) {
            largest = Some((side, path));
        }
    }
    best.or(largest).map(|(_, path)| path)
}

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
enum Source {
    Cache,
    Sidecar,
    Cover,
}

struct Decoded {
    image: Arc<RenderImage>,
    bytes: usize,
    source: Source,
}

/// Decodes one card's thumbnail, scaled to fit `px` on its longest side, as BGRA for GPUI.
fn decode(paths: [(Source, Option<PathBuf>); 3], px: u32) -> Option<Decoded> {
    for (source, path) in paths {
        let Some(path) = path else { continue };
        let Ok(decoded) = image::open(&path) else {
            continue;
        };
        let decoded = if decoded.width() > px || decoded.height() > px {
            decoded.thumbnail(px, px)
        } else {
            decoded
        };
        let mut pixels = decoded.into_rgba8();
        for pixel in pixels.as_chunks_mut::<4>().0 {
            pixel.swap(0, 2);
        }
        let bytes = pixels.len();
        let image = Arc::new(RenderImage::new(vec![image::Frame::new(pixels)]));
        return Some(Decoded {
            image,
            bytes,
            source,
        });
    }
    None
}

struct Cached {
    image: Arc<RenderImage>,
    bytes: usize,
    used: u64,
}

struct ScrollRun {
    speed: f32,
    seconds: f32,
    started: Option<Instant>,
    frames: Vec<f64>,
    last: Option<Instant>,
    /// Visible cards, and those still without a thumbnail, on the first frame after the turn.
    turn: Option<(usize, usize)>,
}

enum Command {
    Scroll { speed: f32, seconds: f32 },
    Cpu,
    Quit,
}

struct Grid {
    saves: Arc<Vec<Save>>,
    thumbs: Option<Arc<PathBuf>>,
    scroll: UniformListScrollHandle,
    columns: usize,
    tile: f32,
    pixels: u32,
    cache: HashMap<usize, Cached>,
    cache_bytes: usize,
    pending: HashSet<usize>,
    failed: HashSet<usize>,
    sources: HashMap<Source, usize>,
    /// First and last visible card, shared with queued decodes so stale ones are skipped.
    visible: Arc<(AtomicUsize, AtomicUsize)>,
    frame: u64,
    selected: Option<usize>,
    run: Option<ScrollRun>,
    started: Instant,
    ready: bool,
    bench: bool,
}

impl Grid {
    fn visible_range(&self) -> Range<usize> {
        let first = self.visible.0.load(Ordering::Relaxed);
        let last = self.visible.1.load(Ordering::Relaxed);
        first..last.max(first)
    }

    fn request(&mut self, ix: usize, cx: &mut Context<Self>) {
        if self.pending.contains(&ix)
            || self.failed.contains(&ix)
            || self.pending.len() >= MAX_IN_FLIGHT
        {
            return;
        }
        self.pending.insert(ix);
        let save = &self.saves[ix];
        let id = save.id.clone();
        let sidecar = save.sidecar.clone();
        let cover = save.cover.clone();
        let thumbs = self.thumbs.clone();
        let px = self.pixels;
        let visible = self.visible.clone();
        let margin = ROW_MARGIN * self.columns;
        cx.spawn(async move |this, cx| {
            let decoded = cx
                .background_executor()
                .spawn(async move {
                    let first = visible.0.load(Ordering::Relaxed).saturating_sub(margin);
                    let last = visible.1.load(Ordering::Relaxed) + margin;
                    if ix < first || ix > last {
                        return Err(());
                    }
                    let cached = thumbs.and_then(|thumbs| cached_thumbnail(&thumbs, &id, px));
                    Ok(decode(
                        [
                            (Source::Cache, cached),
                            (Source::Sidecar, sidecar),
                            (Source::Cover, cover),
                        ],
                        px,
                    ))
                })
                .await;
            this.update(cx, |this, cx| {
                this.pending.remove(&ix);
                match decoded {
                    Err(()) => {}
                    Ok(None) => {
                        this.failed.insert(ix);
                    }
                    Ok(Some(decoded)) => this.insert(ix, decoded, cx),
                }
                cx.notify();
            })
            .ok();
        })
        .detach();
    }

    fn insert(&mut self, ix: usize, decoded: Decoded, cx: &mut Context<Self>) {
        *self.sources.entry(decoded.source).or_default() += 1;
        self.cache_bytes += decoded.bytes;
        self.cache.insert(
            ix,
            Cached {
                image: decoded.image,
                bytes: decoded.bytes,
                used: self.frame,
            },
        );
        let visible = self.visible_range();
        while self.cache_bytes > BUDGET_BYTES {
            let victim = self
                .cache
                .iter()
                .filter(|(key, _)| !visible.contains(key))
                .min_by_key(|(_, cached)| cached.used)
                .map(|(key, _)| *key);
            let Some(victim) = victim else { break };
            if let Some(evicted) = self.cache.remove(&victim) {
                self.cache_bytes -= evicted.bytes;
                // Frees the texture in GPUI's atlas too; dropping the Arc alone leaves it there.
                cx.drop_image(evicted.image, None);
            }
        }
    }

    fn render_rows(&mut self, rows: Range<usize>, cx: &mut Context<Self>) -> Vec<gpui::AnyElement> {
        let columns = self.columns;
        let count = self.saves.len();
        let first = rows.start * columns;
        let last = (rows.end * columns).min(count);
        self.visible.0.store(first, Ordering::Relaxed);
        self.visible.1.store(last, Ordering::Relaxed);
        rows.map(|row| {
            let cards =
                (row * columns..((row + 1) * columns).min(count)).map(|ix| self.card(ix, cx));
            div()
                .flex()
                .gap(px(GAP))
                .px(px(PAD))
                .pb(px(GAP))
                .children(cards)
                .into_any_element()
        })
        .collect()
    }

    fn card(&mut self, ix: usize, cx: &mut Context<Self>) -> impl IntoElement {
        let frame = self.frame;
        let image = self.cache.get_mut(&ix).map(|cached| {
            cached.used = frame;
            cached.image.clone()
        });
        if image.is_none() {
            self.request(ix, cx);
        }
        let selected = self.selected == Some(ix);
        let save = &self.saves[ix];
        let media = div()
            .relative()
            .size(px(self.tile))
            .flex()
            .items_center()
            .justify_center()
            .rounded(px(8.0))
            .p(px(4.0))
            .border_2()
            .border_color(if selected {
                rgb(0x3b82f6)
            } else {
                rgb(0xffffff)
            })
            .child(match image {
                Some(image) => img(image)
                    .size_full()
                    .object_fit(ObjectFit::Contain)
                    .rounded(px(4.0))
                    .into_any_element(),
                None => div()
                    .size_full()
                    .rounded(px(4.0))
                    .bg(rgb(0xececef))
                    .into_any_element(),
            })
            .child(
                div()
                    .absolute()
                    .top(px(6.0))
                    .left(px(6.0))
                    .px(px(4.0))
                    .rounded(px(4.0))
                    .bg(rgb(0x2b2b2e))
                    .text_color(rgb(0xffffff))
                    .text_xs()
                    .child(save.badge.clone()),
            );
        div()
            .id(("card", ix))
            .w(px(self.tile))
            .flex()
            .flex_col()
            .items_center()
            .rounded(px(10.0))
            .hover(|style| style.bg(rgb(0xf4f4f5)))
            .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
            .on_click(cx.listener(move |this, _: &ClickEvent, _, cx| {
                this.selected = Some(ix);
                cx.notify();
            }))
            .child(media)
            .child(
                div()
                    .h(px(CAPTION))
                    .flex()
                    .flex_col()
                    .items_center()
                    .justify_center()
                    .child(
                        div()
                            .text_sm()
                            .text_color(rgb(0x1f1f22))
                            .child(save.title.clone()),
                    )
                    .child(
                        div()
                            .text_xs()
                            .text_color(rgb(0x6b6b73))
                            .child(save.date.clone()),
                    ),
            )
    }

    /// Moves the bench scroll path on by one frame and records the frame's interval.
    fn step_run(&mut self, now: Instant, window: &mut Window) {
        if self.run.is_none() {
            return;
        }
        let range = self.visible_range();
        let shown = (
            range.len(),
            range.filter(|ix| !self.cache.contains_key(ix)).count(),
        );
        let Some(run) = self.run.as_mut() else { return };
        let started = *run.started.get_or_insert(now);
        if let Some(last) = run.last {
            run.frames.push((now - last).as_secs_f64() * 1000.0);
        }
        run.last = Some(now);
        let t = (now - started).as_secs_f32();
        let down = if t < run.seconds {
            t
        } else {
            (2.0 * run.seconds - t).max(0.0)
        };
        if t >= run.seconds && run.turn.is_none() {
            run.turn = Some(shown);
        }
        self.scroll
            .0
            .borrow()
            .base_handle
            .set_offset(point(px(0.0), px(-(down * run.speed))));
        if t >= 2.0 * run.seconds {
            let run = self.run.take().expect("run is set");
            let range = self.visible_range();
            let blank = range
                .clone()
                .filter(|ix| !self.cache.contains_key(ix))
                .count();
            println!(
                "SCROLLED {}",
                serde_json::json!({
                    "frames": run.frames,
                    "visible": range.len(),
                    "blank": blank,
                    "turnVisible": run.turn.map(|turn| turn.0),
                    "turnBlank": run.turn.map(|turn| turn.1),
                    "cachedMB": self.cache_bytes as f64 / 1_048_576.0,
                })
            );
        } else {
            window.request_animation_frame();
        }
    }

    fn command(&mut self, command: Command, cx: &mut Context<Self>) {
        match command {
            Command::Scroll { speed, seconds } => {
                self.run = Some(ScrollRun {
                    speed,
                    seconds,
                    started: None,
                    frames: Vec::new(),
                    last: None,
                    turn: None,
                });
                cx.notify();
            }
            Command::Cpu => println!("CPU {}", cpu_ms()),
            Command::Quit => cx.quit(),
        }
    }
}

impl Render for Grid {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        self.frame += 1;
        self.step_run(Instant::now(), window);
        let width = f32::from(window.viewport_size().width) - SIDEBAR - INSPECTOR - 2.0 * PAD;
        let columns = (((width + GAP) / (ZOOM + GAP)).floor() as usize).max(1);
        let tile = (width - GAP * (columns as f32 - 1.0)) / columns as f32;
        // Card art fills the tile less its padding and border, at the display's scale.
        let pixels = ((tile - 12.0) * window.scale_factor()).ceil() as u32;
        if columns != self.columns || pixels != self.pixels {
            self.columns = columns;
            self.tile = tile;
            self.pixels = pixels;
        }
        if self.bench && !self.ready && self.frame > 1 && self.pending.is_empty() {
            let range = self.visible_range();
            if !range.is_empty()
                && range
                    .clone()
                    .all(|ix| self.cache.contains_key(&ix) || self.failed.contains(&ix))
            {
                self.ready = true;
                println!(
                    "READY {}",
                    serde_json::json!({
                        "firstScreenMs": self.started.elapsed().as_millis(),
                        "saves": self.saves.len(),
                        "columns": columns,
                        "visible": range.len(),
                        "window": window_number(window),
                    })
                );
            }
        }
        let rows = self.saves.len().div_ceil(columns);
        let count = self.saves.len().to_string();
        let sidebar = div()
            .w(px(SIDEBAR))
            .h_full()
            .flex()
            .flex_col()
            .gap(px(4.0))
            .p(px(16.0))
            .bg(rgb(0xfafafa))
            .border_r_1()
            .border_color(rgb(0xe6e6e8))
            .text_sm()
            .child(
                div()
                    .pb(px(12.0))
                    .text_color(rgb(0x1f1f22))
                    .child("Library"),
            )
            .children(
                ["All", "Uncategorized", "Untagged", "Recently Added"].map(|label| {
                    div()
                        .flex()
                        .justify_between()
                        .px(px(8.0))
                        .py(px(6.0))
                        .rounded(px(6.0))
                        .when(label == "All", |row| row.bg(rgb(0xececef)))
                        .child(label)
                        .child(div().text_color(rgb(0x6b6b73)).child(count.clone()))
                }),
            );
        let inspector = div()
            .w(px(INSPECTOR))
            .h_full()
            .flex()
            .flex_col()
            .items_center()
            .justify_center()
            .gap(px(6.0))
            .border_l_1()
            .border_color(rgb(0xe6e6e8))
            .child(
                div().text_color(rgb(0x1f1f22)).child(
                    self.selected
                        .map(|ix| self.saves[ix].title.clone())
                        .unwrap_or_else(|| "Nothing Selected".into()),
                ),
            )
            .child(
                div().text_sm().text_color(rgb(0x6b6b73)).child(
                    self.selected
                        .map(|ix| self.saves[ix].date.clone())
                        .unwrap_or_else(|| "Select a save to see its details.".into()),
                ),
            );
        let grid = uniform_list(
            "grid",
            rows,
            cx.processor(|this, range: Range<usize>, _window, cx| this.render_rows(range, cx)),
        )
        .track_scroll(self.scroll.clone())
        .pt(px(PAD))
        .flex_grow();
        div()
            .size_full()
            .bg(rgb(0xffffff))
            .text_color(rgb(0x1f1f22))
            .flex()
            .child(sidebar)
            .child(div().flex_grow().h_full().flex().flex_col().child(grid))
            .child(inspector)
    }
}

/// The window's macOS window number, so `screencapture -l` can shoot just this window.
fn window_number(window: &Window) -> isize {
    use objc::{msg_send, runtime::Object, sel, sel_impl};
    use raw_window_handle::{HasWindowHandle, RawWindowHandle};
    let Ok(handle) = HasWindowHandle::window_handle(window) else {
        return 0;
    };
    let RawWindowHandle::AppKit(handle) = handle.as_raw() else {
        return 0;
    };
    let view = handle.ns_view.as_ptr() as *mut Object;
    // SAFETY: the handle is the live NSView GPUI draws into.
    unsafe {
        let ns_window: *mut Object = msg_send![view, window];
        msg_send![ns_window, windowNumber]
    }
}

fn cpu_ms() -> f64 {
    let mut usage = std::mem::MaybeUninit::<libc::rusage>::zeroed();
    // SAFETY: getrusage fills the struct it is given.
    let usage = unsafe {
        libc::getrusage(libc::RUSAGE_SELF, usage.as_mut_ptr());
        usage.assume_init()
    };
    let ms = |t: libc::timeval| t.tv_sec as f64 * 1000.0 + t.tv_usec as f64 / 1000.0;
    ms(usage.ru_utime) + ms(usage.ru_stime)
}

fn main() {
    let started = Instant::now();
    let args = parse_args();
    let saves = match load_saves(&args.index, &args.items) {
        Ok(saves) => saves,
        Err(error) => {
            eprintln!(
                "gpui-grid: could not read {}: {error}",
                args.index.display()
            );
            std::process::exit(1);
        }
    };
    if args.bench {
        println!(
            "LOADED {}",
            serde_json::json!({ "saves": saves.len(), "ms": started.elapsed().as_millis() })
        );
    }
    let (sender, receiver) = mpsc::channel::<Command>();
    if args.bench {
        std::thread::spawn(move || {
            for line in std::io::stdin().lines().map_while(Result::ok) {
                let parts: Vec<&str> = line.split_whitespace().collect();
                let command = match parts.as_slice() {
                    ["scroll", speed, seconds] => Command::Scroll {
                        speed: speed.parse().unwrap_or(3000.0),
                        seconds: seconds.parse().unwrap_or(5.0),
                    },
                    ["cpu"] => Command::Cpu,
                    ["quit"] => Command::Quit,
                    _ => continue,
                };
                if sender.send(command).is_err() {
                    break;
                }
            }
        });
    }
    let saves = Arc::new(saves);
    let thumbs = args.thumbs.map(Arc::new);
    let bench = args.bench;
    let (x, y, overlay) = (args.x, args.y, args.overlay);
    Application::new().run(move |cx: &mut App| {
        let bounds = Bounds {
            origin: point(px(x), px(y)),
            size: size(px(1440.0), px(1000.0)),
        };
        let window = cx
            .open_window(
                WindowOptions {
                    window_bounds: Some(WindowBounds::Windowed(bounds)),
                    titlebar: Some(TitlebarOptions {
                        title: Some("Pond GPUI grid spike".into()),
                        ..Default::default()
                    }),
                    focus: !bench,
                    // A non-activating panel that also joins a full-screen Space, so a bench run draws
                    // even when another app is full screen, without taking focus.
                    kind: if overlay {
                        WindowKind::PopUp
                    } else {
                        WindowKind::Normal
                    },
                    ..Default::default()
                },
                |_, cx| {
                    cx.new(|_| Grid {
                        saves,
                        thumbs,
                        scroll: UniformListScrollHandle::new(),
                        columns: 1,
                        tile: ZOOM,
                        pixels: 0,
                        cache: HashMap::new(),
                        cache_bytes: 0,
                        pending: HashSet::new(),
                        failed: HashSet::new(),
                        sources: HashMap::new(),
                        visible: Arc::new((AtomicUsize::new(0), AtomicUsize::new(0))),
                        frame: 0,
                        selected: None,
                        run: None,
                        started,
                        ready: false,
                        bench,
                    })
                },
            )
            .expect("open the window");
        if bench {
            let view = window
                .update(cx, |_, _, cx| cx.entity())
                .expect("window is open");
            cx.spawn(async move |cx| loop {
                cx.background_executor()
                    .timer(Duration::from_millis(10))
                    .await;
                while let Ok(command) = receiver.try_recv() {
                    if view
                        .update(cx, |grid, cx| grid.command(command, cx))
                        .is_err()
                    {
                        return;
                    }
                }
            })
            .detach();
        }
        cx.on_window_closed(|cx| cx.quit()).detach();
    });
}
