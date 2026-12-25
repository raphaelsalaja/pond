cask "pond" do
  arch arm: "arm64", intel: "x64"

  version "2.12.11"
  sha256 arm:   "17b20c34d53ae1bebf3ade266af086e6ba803e534071d36fb7f6312d79c57c9b",
         intel: "d47f34a966bc52bad07a836c02418496e4b8fb8ca772512d5aa001571cc58ec0"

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
