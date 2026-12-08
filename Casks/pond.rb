cask "pond" do
  arch arm: "arm64", intel: "x64"

  version "2.9.1"
  sha256 arm:   "af49c9d62a390e074b203fbc319e85ba5c163c15efa431889083f9bf5bc33072",
         intel: "573ab66007f55c8b8c378546a6e1af0ead0701f8a88c1e90264eafadc7fdb5bd"

  url "https://github.com/raphaelsalaja/pond/releases/download/v#{version}/Pond-#{version}-#{arch}.dmg"
  name "Pond"
  desc "Local-first archive for things you save from the web"
  homepage "https://github.com/raphaelsalaja/pond"

  livecheck do
    url :url
    strategy :github_latest
  end

  depends_on macos: :ventura

  app "Pond.app"

  zap trash: [
    "~/Library/Application Support/pond",
    "~/Library/Logs/pond",
    "~/Library/Preferences/so.pond.desktop.plist",
  ]
end
