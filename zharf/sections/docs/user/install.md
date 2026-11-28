### Intel Macs

There is no `zharf-code` executable for Intel Macs (the desktop app is available). To
run a server there, build it from source with `vp`, which provides the Node version it needs
([Install vp](../operations/00_development.md#first-checkout)):

```bash
git clone https://github.com/ZharfAI/zharf-code
cd zharf-code && vp i && vp run build:desktop
node apps/server/dist/bin.mjs
```

`zharf-code update` and the background service do not apply to a server run this way;
update it with `git pull` and a rebuild.

## Desktop app

Download Zharf Code for macOS, Windows or Linux from
[platform.zharf.ai/code](https://platform.zharf.ai/code). The same files are attached to each
[GitHub release](https://github.com/ZharfAI/zharf-code/releases). Downloads and updates come
from platform.zharf.ai, so they also work on Iran's national network.

| Platform       | File                                                                 |
| -------------- | -------------------------------------------------------------------- |
| macOS          | `Zharf-Code-<version>-arm64.dmg` (Apple silicon), `-x64.dmg` (Intel) |
| Windows        | `Zharf-Code-<version>-x64.exe`, `-arm64.exe`                         |
| Debian, Ubuntu | `sudo apt install ./Zharf-Code-<version>-amd64.deb` (or `arm64.deb`) |
| Other Linux    | `Zharf-Code-x86_64.AppImage`, `Zharf-Code-arm64.AppImage`            |

The macOS app is signed and notarized by Apple, so it opens like any other app. The Windows
installer is not code-signed yet: if SmartScreen warns the first time, choose
**More info → Run anyway**.

- **Linux**: `uname -m` says which file to take: `x86_64` → `x86_64.AppImage` or `amd64.deb`,
  `aarch64` → `arm64.AppImage` or `arm64.deb`. Start an AppImage from its folder with
  `chmod +x ./Zharf-Code-x86_64.AppImage && ./Zharf-Code-x86_64.AppImage`. The `.deb` updates
  itself and asks for your password for each update; without a password prompt the update
  fails, so install the new `.deb` the same way.

## Mobile app

The Zharf Code phone apps are not released yet. Until they are, open the web app from your
phone's browser through [remote access](./remote-access.md).
