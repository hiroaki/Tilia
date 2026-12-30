# GPX 出力

[English](README.md)

`x-gpx-export` は、Tilia に登録された GPX エントリーを選び、必要な種別のデータをローカルの GPX ファイルとしてダウンロードするプラグインです。GPX エディタとは独立して利用できます。

<a id="installation"></a>

## 導入方法

利用には `tilia-gpx-domain`、`tilia-panel`、`tilia-toolbar` が必要ですが、Tilia が自動で有効にします。ファイルの読み込み、地図表示、ステータス通知、編集機能には、それぞれ必要なプラグインを追加します。[ルート README の基本的な使い方](../../README.ja.md#basic-usage)に従って地図を用意し、次のように設定します。

```js
import { createDefaultTiliaApp } from "./src/index.js";

const app = createDefaultTiliaApp("map", {
  plugins: ["tilia-gpx-input", "tilia-gpx-renderer", "tilia-file-import", "x-gpx-export"],
  pluginOptions: {
    "x-gpx-export": { creator: "Tilia" },
  },
});
await app.ready;
```

既存のアプリには `await app.use("x-gpx-export")` で追加できます。編集したデータを出力する場合は [GPX エディタ](../x-gpx-editor/README.ja.md)も有効にしてください。

<a id="configuration"></a>

## 設定

| オプション | 意味 |
| --- | --- |
| `creator` | 出力する GPX の `creator` 属性。既定値は `"Tilia"` |
| `position`, `priority`, `edgePolicy`, `rank` | 共通のツールバー配置・順序設定。詳しくは[操作部品の配置](../../docs/PLUGINS.ja.md#control-placement) |

<a id="usage"></a>

## 使い方

**GPX export** を開き、**Layer** で GPX エントリーを選び、**Include** で **Waypoints**、**Routes**、**Tracks** のうち出力する種別を選びます。地図上で非表示になっているエントリーも選べます。**Export GPX** を押した時点で登録されている最新のデータが出力されます。編集した下書きを出力するには、先に **Save Copy** で保存し、新しいエントリーを選びます。

既定では全種別が選択されています。パネルを閉じて開き直しても、選んだエントリーと種別の選択は保持されます。エントリーを切り替えても種別の選択は引き継がれます。件数が 0 の種別はチェックが付いたまま操作できなくなります。その種別が再び選べるようになると、以前の選択状態に戻ります。プラグインを再導入すると選択は既定の状態に戻ります。

<a id="output"></a>

## 出力ファイル

空の GPX エントリーも出力できます。出力する種別をすべて解除した場合も、対応するメタデータは保持されます。**Export GPX** が無効になるのは、出力対象の GPX エントリーがない場合だけです。出力ファイルは対応するメタデータと選んだ種別のデータ構造を保持し、空のルート、トラック、セグメントも含みます。

出力ファイルでは経度 `+180` を `-180` として記録します。出力に点が 1 つ以上ある場合、ファイルに含まれる全地点の緯度・経度の最小値と最大値を、出力時の座標に基づいて計算し、メタデータの `bounds` に記録します。反子午線をまたぐ場合も同じ計算を使います。出力に点がなければ `bounds` は省略されます。

出力は Tilia の GPX モデルが保持するデータに限ります。任意の XML 拡張や未対応の属性は保持しません。ウェイポイントやルートポイントなどの対応済みの `sym` は出力しますが、図柄や表示設定は GPX に追加されません。元のエントリーは変更しません。

出力には XML で有効な文字と ISO 形式で表現可能な日時が必要です。対応するデータモデルは [GPX データとコマンド](../../docs/API.ja.md#gpxデータとコマンド)を参照してください。出力したファイルを再取り込みする場合は、アプリで設定した[入力制限](../../docs/API.ja.md#gpx-入力の制限)が適用されます。
