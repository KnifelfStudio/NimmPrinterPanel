# N1 标签

精臣（Niimbot）N1 标签打印机的网页版标签编辑器。在浏览器里设计标签，通过 USB 或蓝牙直接打印。纯前端，没有后端，不需要账号。

**在线访问：<https://nimm-n1.knifelf.club>**

> 本项目是个人开源项目，与精臣官方无关。

## 功能

- **元素**：文本、时间、序列号、条形码、二维码、图片、矩形、椭圆、直线、边框
- **编辑**：对齐、镜像、层级、吸附、撤销 / 重做、右键菜单和快捷键
- **所见即所得**：按 `P` 打开像素预览，看到的就是发给打印机的黑白点阵
- **批量打印**：粘贴表格或导入 CSV，用 `{列名}` 绑定内容
- **模板**：保存在浏览器本地，支持导出和导入备份
- **标签纸**：可选或自定义尺寸的间隙（模切）标签，支持透明和白色，支持横向和竖向
- **字体**：内置缝合像素 12px 字体（小字号更清晰），也可使用系统字体或上传字体

## 使用要求

- 桌面版 **Chrome** 或 **Edge**（依赖 Web Serial 和 Web Bluetooth，不支持 Safari、Firefox 和 iOS）
- Niimbot **N1** 打印机（其他型号未适配）

## 快速上手

1. 打开 <https://nimm-n1.knifelf.club>
2. 添加元素，编辑标签
3. 点击「连接打印机」，选择 USB 数据线或蓝牙
4. 点击「打印」

按 `?` 查看全部快捷键。

打印位置有偏差时，到「设置 › 打印机 › 打印偏移」调整，再打印校准标签确认。蓝牙打印尚未经过真机验证，建议优先使用 USB。

## 数据与隐私

模板、字体、图片和设置都只存在你本机的浏览器里，不会上传。清除浏览器数据会一并删除它们，请定期在「设置 › 数据」里导出备份。

## 本地开发

需要 Node.js 22.22.2+、24.15+ 或 26+。

```bash
npm install
npm run dev      # 启动开发服务器
npm test         # 单元测试
npm run build    # 类型检查并构建到 dist/
```

`dist/` 是纯静态文件，可以部署到任意静态托管。非 `localhost` 访问时必须使用 HTTPS，否则浏览器不允许连接打印机。

`npm run smoke:*` 是无头 Chrome 冒烟检查，需要本机装有 Chrome（可用环境变量 `CHROME_PATH` 指定路径）。

技术栈：Vite、React、TypeScript、Fabric.js、bwip-js、Zustand。打印协议为自行实现，见 [`src/printer/`](src/printer/) 和 [协议记录](docs/superpowers/specs/n1-protocol-facts.md)。

## 致谢

- [niimbluelib](https://github.com/MultiMote/niimbluelib)（MIT）：打印协议参考
- [Fabric.js](https://fabricjs.com/)（MIT）：画布编辑
- [bwip-js](https://github.com/metafloor/bwip-js)（MIT）：条码与二维码生成
- [缝合像素字体 Fusion Pixel Font](https://github.com/TakWolf/fusion-pixel-font)（SIL OFL 1.1）：内置字体

## 许可证

本项目以 [GNU General Public License v3.0 或更高版本](LICENSE) 开源。

内置字体不适用 GPL，仍按其原许可证分发，见 [`public/fonts/OFL.txt`](public/fonts/OFL.txt) 和 [`public/fonts/LICENSES/`](public/fonts/LICENSES/)。
