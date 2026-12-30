# OpenTopoMap

[English](README.md)

`x-opentopomap-base-maps` は、[OpenTopoMap](https://opentopomap.org/about) を Tilia の背景地図に追加するプラグインです。ほかに必要なプラグインはありません。

<a id="installation-and-use"></a>

## 導入と利用

[ルート README](../../README.ja.md#basic-usage) に従って地図を用意し、このプラグインと背景地図の選択メニューを有効にします。

```js
const app = createDefaultTiliaApp("map", {
  plugins: ["tilia-base-maps-control", "x-opentopomap-base-maps"],
});
await app.ready;
```

既存のアプリには `await app.use("x-opentopomap-base-maps")` で追加できます。追加しただけでは表示中の地図は変わりません。背景地図の選択メニューから OpenTopoMap を選びます。

<a id="registered-map"></a>

## 登録される地図

| ID | メニューの表示名 | 内容 |
| --- | --- | --- |
| `opentopomap` | OpenTopoMap | 地形図 |

既定では選択メニューに表示されます。プラグイン固有の設定はありません。アプリケーション共通の `baseLayerOverrides` で ID `opentopomap` に対して設定を上書きできます。設定方法と初期地図の指定に関する制約は[背景地図](../../docs/PLUGINS.ja.md#base-maps)を参照してください。

タイル画像の取得には OpenTopoMap の配信サービスへの接続が必要です。登録される地図には提供元の帰属表示（地図データ：OpenStreetMap contributors、SRTM、地図スタイル：OpenTopoMap、CC BY-SA）が付きます。配信元の提供範囲や利用条件を確認してください。

[ビューアサンプル](../../samples/viewer/index.html)で試せます。
