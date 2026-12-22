cask "pond" do
  arch arm: "arm64", intel: "x64"

  version "2.12.3"
  sha256 arm:   "6526dbf201138ed3f0e85208bd1aa134bb4d282cce7502a62ab985bbf8b20660",
         intel: "94c19aef0f8083f18855f6659e1ef1c461a79cf49e6046aa42aabc06d8d03c81"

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
