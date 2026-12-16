cask "pond" do
  arch arm: "arm64", intel: "x64"

  version "2.12.0"
  sha256 arm:   "5d80d3906d83be57ef9fdd1cbfeb0112b76149a2492ba84b6036043b2436e824",
         intel: "493c9e277a65ecaf89ec8219401eda7d614a2f6fc1f15d563a105901ef36459d"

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
