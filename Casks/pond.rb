cask "pond" do
  arch arm: "arm64", intel: "x64"

  version "2.12.10"
  sha256 arm:   "1f7ef609dc6c088bbfddf1041206946adbdab125677c5137f806368ac2e8f7fe",
         intel: "103cfe3804699a227baf921a2146123c9d1851a298088b733ade401b62cc897e"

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
