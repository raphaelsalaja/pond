cask "pond" do
  arch arm: "arm64", intel: "x64"

  version "2.12.1"
  sha256 arm:   "e65333d72f17f2ca81c3dc824f0ebfe0fb7a8904e92ac3e2f99a13d50050799a",
         intel: "1888e8e25bb99a011a3e5b60f0668706c8195de06dbea32c3dd317db673b7f5f"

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
