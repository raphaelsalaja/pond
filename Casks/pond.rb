cask "pond" do
  arch arm: "arm64", intel: "x64"

  version "2.12.6"
  sha256 arm:   "7be6ac8e5f887ec0df7b510f73a00f816faeeca1d33d34cb2e027184864fd08d",
         intel: "8e450be941382935712832cb1c3ca7210c2518cc05d438c960e5bf96144cf02a"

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
