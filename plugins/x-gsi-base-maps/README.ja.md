# 地理院地図

[English](README.md)

`x-gsi-base-maps` は、国土地理院の地理院タイルを Tilia の背景地図に追加するプラグインです。ほかに必要なプラグインはありません。

<a id="installation-and-use"></a>

## 導入と利用

[ルート README](../../README.ja.md#basic-usage) に従って地図を用意し、このプラグインと背景地図の選択メニューを有効にします。

```js
const app = createDefaultTiliaApp("map", {
  plugins: ["tilia-base-maps-control", "x-gsi-base-maps"],
});
await app.ready;
```

既存のアプリには `await app.use("x-gsi-base-maps")` で追加できます。追加しただけでは表示中の背景地図は変わりません。背景地図の選択メニューから切り替えます。

<a id="registered-maps"></a>

## 登録される地図

| ID | メニューの表示名 | 内容 |
| --- | --- | --- |
| `gsi-std` | GSI Standard | 標準地図 |
| `gsi-pale` | GSI Pale | 淡色地図 |

どちらも既定では選択メニューに表示されます。プラグイン固有の設定はありません。ID ごとの表示・設定の上書きにはアプリケーション共通の `baseLayerOverrides` を利用できます。設定方法と初期地図の指定に関する制約は[背景地図](../../docs/PLUGINS.ja.md#base-maps)を参照してください。

タイル画像は国土地理院の配信サービスから直接取得します。配信元への接続が必要で、国土地理院の帰属表示が付きます。提供範囲や利用条件については[地理院タイル一覧](https://maps.gsi.go.jp/development/ichiran.html)を参照してください。

[ビューアサンプル](../../samples/viewer/index.html)で試せます。
