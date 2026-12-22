# ReefSchool — 浅い海の魚群（TypeScript + three.js）

![水中から海面へ向けて見上げた魚群](docs/fish-school.gif)

LLM（Claude Opus 5.5）が TypeScript と three.js r174 で書いた、浅い海の魚群のデモです。
大きなアジ 1,600 匹と小さな魚 8,400 匹、計 1 万匹が群れで泳ぎます。

同じページが、ブラウザでも、C# で作ったゲームエンジンの上でも動きます。
エンジンの上では、1920×1080・1 万匹で 60 fps（frame 間隔の中央値 16.66〜16.67 ms）を確かめています。

![主役のアジを、少し下から斜め前に見たところ](docs/fish-hero.gif)

## ブラウザで動かす

`game/src` を、何かの HTTP server で配信して `browser.html` を開きます（three.js は CDN から読みます）。

```sh
cd game/src
python -m http.server 8000
# http://localhost:8000/browser.html を開く
```

- `?view=default|hero|sand|up|school|herolow|herohead|headfront|headlow|headhigh` で視点を選べます。
- `view` を付けずに開くと操作できます。1〜5 で視点を切り替え、0 で自由カメラ（ドラッグで向き、W/A/S/D/Q/E で移動）、H でヘルプ。

## TypeScript の build

`game/ts/*.ts` がソースで、`game/src/*.js` は tsc の出力です（手で直していません）。

```sh
cd game
npm install
npm run build   # ts/ → src/
```

## ファイル

| 場所 | 中身 |
|---|---|
| `game/ts/` | ソース（TypeScript）。`index.ts` がシーン・視点・毎 frame の処理、`school.ts` が群れの計算、`fishgeo.ts`・`fishmat.ts` が魚の形と質感、`env.ts`・`caustics.ts`・`surface.ts`・`seabed.ts`・`particles.ts`・`post.ts` が水の光・海底・粒子・後処理 |
| `game/src/` | tsc の出力と、ページ（`index.html` はエンジン用、`browser.html` はブラウザ用） |
| `game/src/assets/ground/` | 砂と岩の画像（Poly Haven、CC0） |
| `game/offload/` | エンジンの道具が `school.ts` の群れの計算から作った C#（エンジンの上では、この C# が JS の代わりに動く）。参考として置いています |
| `game/Program.cs` | エンジンの上で動かすときの入口（エンジンを起動するだけ） |

エンジン本体は [unagiHuman/LLMGameEngine](https://github.com/unagiHuman/LLMGameEngine) で公開しています（MIT、開発中）。エンジンの上で build するためのビルド済み SDK は、まだ配布していません。

## 素材とライセンス

- このリポジトリのコード：[MIT License](LICENSE)。
- 砂と岩の画像（`game/src/assets/ground/`）：[Poly Haven](https://polyhaven.com/) の sand_03・rocks_ground_02・coast_sand_rocks_02（CC0 1.0）。
- three.js：[MIT License](https://github.com/mrdoob/three.js/blob/dev/LICENSE)。このリポジトリには含めず、`browser.html` が CDN から読みます。
- 魚の形と模様は、すべてコードで作っています（画像は使っていません）。
