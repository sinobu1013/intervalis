#!/usr/bin/env node
/**
 * Intervalis ドキュメント PDF 自動生成スクリプト
 *
 * 【概要】
 *   `docs/` 配下の Markdown・スクリーンショット画像・Mermaid 図を統合し、
 *   iPad やスマートフォンでも読みやすいレイアウトに最適化した PDF 2 本を
 *   プロジェクトと同階層の兄弟フォルダ（デフォルト: `../intervalis-pdf`）へ出力します。
 *
 * 【セキュリティ・プライバシー設計】
 *   1. 完全オフライン動作:
 *      - 外部 CDN を一切使用せず、Mermaid は `node_modules/mermaid/dist/mermaid.min.js`
 *        からローカル注入します。
 *      - Playwright の `page.route()` で `http://` / `https://` 通信をすべて遮断します。
 *      - Markdown 内の外部画像 URL (`http://` / `https://`) はフェッチせず警告ログを出して
 *        安全にスキップします。
 *   2. プライバシー配慮:
 *      - ユーザー名や `C:\Users\...` などの絶対パスは一切ハードコードせず、
 *        すべて `import.meta.url` 起点の相対パスで解決します。
 *      - 出力先はデフォルト `../intervalis-pdf`、環境変数 `INTERVALIS_PDF_OUT_DIR` で上書き可能です。
 *   3. パストラバーサル対策:
 *      - Markdown 内のローカル画像リンクを解決する際、URL デコード・NULL バイト拒否・
 *        `path.resolve()` による正規化の後、`docs/` 配下に収まっていることを論理パスと
 *        実パス (`fs.realpath`) の両面で検証してから読み込みます。
 *   4. 一時ファイル非生成:
 *      - 中間 HTML はディスクへ書き出さず、`page.setContent()` でメモリ上処理します。
 *        出力先フォルダには PDF ファイルのみを出力します。
 *
 * 【使い方】
 *   npm run docs:pdf                 # 2本とも生成
 *   npm run docs:pdf -- --only=user  # ユーザー向け使用説明書のみ生成
 *   npm run docs:pdf -- --only=design # エンジニア向け設計書・仕様書のみ生成
 */

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Marked } from "marked";
import { chromium } from "playwright-core";

// ============================================================================
// パス定義（すべてスクリプト自身の位置から相対解決）
// ============================================================================
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, "..");
const DOCS_DIR = path.resolve(PROJECT_ROOT, "docs");
const DESIGN_DIR = path.resolve(DOCS_DIR, "design");
const PACKAGE_JSON_PATH = path.resolve(PROJECT_ROOT, "package.json");
const MERMAID_SCRIPT_PATH = path.resolve(
  PROJECT_ROOT,
  "node_modules",
  "mermaid",
  "dist",
  "mermaid.min.js"
);

// ローカル画像の許可拡張子ホワイトリストと MIME タイプ
const ALLOWED_IMAGE_MIME = Object.freeze({
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
});

// ============================================================================
// CLI 引数パース・出力先決定
// ============================================================================

/**
 * コマンドライン引数を解析し、生成対象ターゲット配列を返す。
 * 対応オプション:
 *   --only=user | --only user
 *   --only=design | --only design
 *   --help | -h
 */
function parseCliArgs(argv) {
  let only = null;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      printUsage();
      process.exit(0);
    }

    if (arg.startsWith("--only=")) {
      only = arg.slice("--only=".length).trim().toLowerCase();
      continue;
    }

    if (arg === "--only") {
      only = (argv[i + 1] ?? "").trim().toLowerCase();
      i += 1;
      continue;
    }

    console.error(`[ERROR] 未対応の引数です: ${arg}`);
    printUsage();
    process.exit(1);
  }

  if (only === null) {
    return ["user", "design"];
  }
  if (only === "user" || only === "design") {
    return [only];
  }

  console.error(
    `[ERROR] --only には "user" または "design" を指定してください（指定値: "${only}"）。`
  );
  printUsage();
  process.exit(1);
}

function printUsage() {
  console.log(
    [
      "使い方: node scripts/build-docs-pdf.mjs [オプション]",
      "",
      "オプション:",
      "  --only=user     Intervalis_UserGuide.pdf のみ生成",
      "  --only=design   Intervalis_DesignSpec.pdf のみ生成",
      "  -h, --help      このヘルプを表示",
      "",
      "環境変数:",
      "  INTERVALIS_PDF_OUT_DIR  出力先ディレクトリを上書き（デフォルト: ../intervalis-pdf）",
    ].join("\n")
  );
}

/**
 * 出力先ディレクトリを解決する。
 * デフォルトはプロジェクトルートの兄弟フォルダ `../intervalis-pdf`。
 * 環境変数 `INTERVALIS_PDF_OUT_DIR` が指定されている場合はそれを優先する。
 */
function resolveOutputDir() {
  const override = process.env.INTERVALIS_PDF_OUT_DIR?.trim();
  if (override) {
    return path.resolve(PROJECT_ROOT, override);
  }
  return path.resolve(PROJECT_ROOT, "..", "intervalis-pdf");
}

/**
 * ログ出力用のプライバシー配慮パス文字列を生成する。
 * プロジェクトルートからの相対パスを `/` 区切りで返すことで、
 * 環境固有のユーザーディレクトリ名等がログへ不要に出力されるのを抑える。
 */
function toDisplayPath(targetPath) {
  const rel = path.relative(PROJECT_ROOT, targetPath);
  return (rel || ".").split(path.sep).join("/");
}

/**
 * 日本時間 (JST / Asia/Tokyo) の見やすい日時文字列を生成する。
 */
function formatJstTimestamp(date = new Date()) {
  const parts = new Intl.DateTimeFormat("ja-JP", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(date);

  const get = (type) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}年${get("month")}月${get("day")}日 ${get("hour")}:${get("minute")} (JST)`;
}

/**
 * バイト数を読みやすい単位 (KB / MB) に整形する。
 */
function formatFileSize(bytes) {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB (${bytes.toLocaleString("en-US")} bytes)`;
  }
  return `${(bytes / 1024).toFixed(1)} KB (${bytes.toLocaleString("en-US")} bytes)`;
}

// ============================================================================
// 文字列エスケープ・スラッグ・パス検証ユーティリティ
// ============================================================================

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * CSS の `content: "..."` 文字列リテラルへ安全に埋め込むためのエスケープ処理。
 */
function escapeCssString(value) {
  return String(value)
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\r?\n/g, " ");
}

function unescapeHtmlEntities(value) {
  return String(value)
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

/**
 * 見出しテキストから URL フラグメント用の安定したスラッグを生成する。
 * 日本語文字・英数字を保持し、記号や空白をハイフンへ正規化する。
 */
function slugifyHeading(text) {
  const cleaned = String(text)
    .replace(/<[^>]+>/g, "")
    .replace(/`/g, "")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]+/gu, "")
    .replace(/[\s_]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return cleaned || "section";
}

/**
 * Markdown ファイルの相対パスからドキュメント単位の安全な接頭辞を生成する。
 */
function toDocKey(mdFilePath) {
  const rel = path.relative(DOCS_DIR, mdFilePath).split(path.sep).join("/");
  return rel
    .replace(/\.md$/i, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

/**
 * パストラバーサル防止用の包含チェック。
 * targetPath が parentDir 配下に厳密に収まっている場合のみ true を返す。
 */
function isPathInside(parentDir, targetPath) {
  const rel = path.relative(parentDir, targetPath);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

/**
 * 比較用にリポジトリ内相対パスを正規化（`/` 区切り・小文字統一は Windows 向け配慮）。
 */
function normalizeDocRelPath(filePath) {
  return path.relative(DOCS_DIR, filePath).split(path.sep).join("/");
}

// ============================================================================
// ドキュメント自動収集
// ============================================================================

/**
 * ターゲット種別 ("user" | "design") に応じて読み込む Markdown ファイル一覧を収集する。
 * `design` は `docs/SPEC.md` に続けて `docs/design/` 配下の全 `.md` をファイル名昇順で自動収集する。
 */
async function collectSourceDocuments(target, appVersion) {
  if (target === "user") {
    const userGuidePath = path.join(DOCS_DIR, "USER_GUIDE.md");
    await assertFileExists(userGuidePath, "ユーザーガイド (docs/USER_GUIDE.md)");
    return {
      key: "user",
      outputFileName: "Intervalis_UserGuide.pdf",
      documentTitle: "Intervalis 使用説明書（ユーザーガイド）",
      docTypeLabel: "ユーザー向け使用説明書",
      coverBadge: "USER GUIDE",
      coverDescription:
        "Intervalis の基本操作・プリセット管理・最前面ミニモード・休憩無視検知・通知設定をまとめた公式ガイドです。",
      tocMaxDepth: 3,
      includeH1InToc: false,
      appVersion,
      files: [userGuidePath],
    };
  }

  // design: docs/SPEC.md + docs/design/*.md（ファイル名昇順）
  const files = [];
  const specPath = path.join(DOCS_DIR, "SPEC.md");
  try {
    const stat = await fs.stat(specPath);
    if (stat.isFile()) {
      files.push(specPath);
    }
  } catch {
    console.warn(`[WARN] 仕様書ファイルが見つかりません: ${toDisplayPath(specPath)}`);
  }

  try {
    const entries = await fs.readdir(DESIGN_DIR, { withFileTypes: true });
    const designFiles = entries
      .filter((entry) => entry.isFile() && /\.md$/i.test(entry.name))
      .map((entry) => entry.name)
      // 数値接頭辞 (01_, 02_, ..., 10_) を自然順昇順で並べる
      .sort((a, b) => a.localeCompare(b, "en", { numeric: true, sensitivity: "base" }))
      .map((name) => path.join(DESIGN_DIR, name));

    files.push(...designFiles);
  } catch (err) {
    console.warn(
      `[WARN] 設計書ディレクトリを読み込めませんでした (${toDisplayPath(DESIGN_DIR)}): ${
        err instanceof Error ? err.message : String(err)
      }`
    );
  }

  if (files.length === 0) {
    throw new Error("設計書 PDF に収録する Markdown ファイルが 1 件も見つかりませんでした。");
  }

  return {
    key: "design",
    outputFileName: "Intervalis_DesignSpec.pdf",
    documentTitle: "Intervalis 設計書・仕様書",
    docTypeLabel: "エンジニア向け設計書・仕様書",
    coverBadge: "DESIGN SPECIFICATION",
    coverDescription:
      "Intervalis の最小仕様書・システム構成・データ設計・画面仕様・動作シーケンスを 1 冊に統合した技術資料です。",
    tocMaxDepth: 3,
    includeH1InToc: true,
    appVersion,
    files,
  };
}

async function assertFileExists(filePath, label) {
  try {
    const stat = await fs.stat(filePath);
    if (!stat.isFile()) {
      throw new Error(`${label} がファイルではありません: ${toDisplayPath(filePath)}`);
    }
  } catch {
    throw new Error(`${label} が見つかりません: ${toDisplayPath(filePath)}`);
  }
}

// ============================================================================
// Markdown -> HTML 変換・画像 Base64 埋め込み・内部リンク解決
// ============================================================================

/**
 * 生 HTML 断片内の `<img ... src="...">` を、後段の統一画像埋め込み処理が扱う
 * `data-md-src="..."` へ変換する（外部 URL の即時フェッチを構造的に防止する）。
 */
function rewriteRawHtmlImageTags(rawHtml) {
  return rawHtml.replace(/<img\b([^>]*?)>/gi, (fullMatch, attrs) => {
    // すでに data-md-src が付いている場合はそのまま返す
    if (/\bdata-md-src\s*=/i.test(attrs)) {
      return fullMatch;
    }
    const rewrittenAttrs = attrs.replace(
      /\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i,
      (_m, dQuoted, sQuoted, unquoted) => {
        const srcVal = dQuoted ?? sQuoted ?? unquoted ?? "";
        if (/^data:/i.test(srcVal.trim())) {
          return `src="${escapeHtml(srcVal)}"`;
        }
        return `data-md-src="${escapeHtml(srcVal)}"`;
      }
    );
    const hasClass = /\bclass\s*=/i.test(rewrittenAttrs);
    const classPart = hasClass ? "" : ' class="doc-image"';
    return `<img${classPart}${rewrittenAttrs}>`;
  });
}

/**
 * 単一の Markdown ファイルを HTML へ変換し、見出し情報と Mermaid ブロック数を収集する。
 */
async function convertMarkdownDocument({
  mdFilePath,
  docsRealDir,
  anchorLookup,
  headings,
  stats,
  sectionIndex,
}) {
  const markdown = await fs.readFile(mdFilePath, "utf8");
  const docRelPath = normalizeDocRelPath(mdFilePath);
  const docKey = toDocKey(mdFilePath);
  const docSectionId = `doc-${sectionIndex}-${docKey}`;
  const slugUsage = new Map();
  let firstHeadingId = null;
  let docTitle = path.basename(mdFilePath, ".md");

  // 仕様書 (SPEC.md) のようなフェンス外複数行テキストでも改行が潰れないよう breaks: true を有効化
  const marked = new Marked({
    gfm: true,
    breaks: true,
  });

  marked.use({
    renderer: {
      heading(token) {
        const inlineHtml = this.parser.parseInline(token.tokens);
        const plainText = unescapeHtmlEntities(inlineHtml.replace(/<[^>]+>/g, "")).trim();
        const baseSlug = slugifyHeading(plainText);
        const count = slugUsage.get(baseSlug) ?? 0;
        slugUsage.set(baseSlug, count + 1);
        const uniqueSlug = count === 0 ? baseSlug : `${baseSlug}-${count + 1}`;
        const id = `${docKey}--${uniqueSlug}`;

        if (!firstHeadingId) {
          firstHeadingId = id;
          if (token.depth === 1 && plainText) {
            docTitle = plainText;
          }
        }

        // 章内リンクおよび他ドキュメントからの `#見出し` リンク解決用マップへ登録
        const exactKey = `${docRelPath.toLowerCase()}#${baseSlug}`;
        if (!anchorLookup.byDocAndSlug.has(exactKey)) {
          anchorLookup.byDocAndSlug.set(exactKey, id);
        }

        headings.push({
          depth: token.depth,
          plainText,
          id,
          docRelPath,
        });

        return `<h${token.depth} id="${escapeHtml(id)}">${inlineHtml}</h${token.depth}>\n`;
      },

      code(token) {
        const lang = (token.lang ?? "").trim().split(/\s+/)[0].toLowerCase();
        if (lang === "mermaid") {
          stats.mermaidBlocks += 1;
          const blockIdx = stats.mermaidBlocks;
          // HTML エスケープ済みのソースを .mermaid へ格納し、ブラウザ側で mermaid.run() 実行
          return [
            `<div class="mermaid-wrapper">`,
            `  <div class="mermaid" data-mermaid-index="${blockIdx}" data-source-file="${escapeHtml(
              docRelPath
            )}">${escapeHtml(token.text)}</div>`,
            `</div>\n`,
          ].join("\n");
        }

        const langClass = lang ? ` class="language-${escapeHtml(lang)}"` : "";
        return `<pre class="code-block"><code${langClass}>${escapeHtml(token.text)}</code></pre>\n`;
      },

      image(token) {
        const rawHref = (token.href ?? "").trim();
        const alt = escapeHtml(token.text ?? "");
        const titleAttr = token.title ? ` title="${escapeHtml(token.title)}"` : "";
        // 生 URL を直接 src に書かず data-md-src へ退避し、検証済み Base64 Data URI のみ埋め込む
        return `<img class="doc-image" data-md-src="${escapeHtml(rawHref)}" alt="${alt}"${titleAttr} />`;
      },

      html(token) {
        return rewriteRawHtmlImageTags(token.text ?? "");
      },

      link(token) {
        const labelHtml = this.parser.parseInline(token.tokens);
        const rawHref = (token.href ?? "").trim();
        const titleAttr = token.title ? ` title="${escapeHtml(token.title)}"` : "";

        // 統合 PDF 内のドキュメント間リンクは全ファイル解析後に解決するため属性で一時保持する
        if (/^(https?:|mailto:)/i.test(rawHref)) {
          return `<a href="${escapeHtml(rawHref)}" class="external-link"${titleAttr}>${labelHtml}</a>`;
        }

        return `<a data-md-href="${escapeHtml(rawHref)}" data-md-source="${escapeHtml(
          docRelPath
        )}"${titleAttr}>${labelHtml}</a>`;
      },
    },
  });

  let html = marked.parse(markdown);
  if (typeof html !== "string") {
    html = await html;
  }

  // ドキュメント先頭アンカーをマップへ登録
  anchorLookup.byDocPath.set(docRelPath.toLowerCase(), firstHeadingId ?? docSectionId);

  // この Markdown ファイルの配置ディレクトリを基準にローカル画像を Base64 埋め込み
  html = await embedImagesInHtml(html, mdFilePath, docsRealDir, stats);

  // 単独画像＋直後のイタリックキャプションを <figure> でまとめ、改ページ分断を防止
  html = wrapStandaloneImagesInFigures(html);

  return {
    docRelPath,
    docTitle,
    docSectionId,
    html,
  };
}

/**
 * HTML 内の `data-md-src` を検証・読み込みし、ローカル画像を Base64 Data URI へ変換する。
 *
 * 【セキュリティ対策】
 *   - 外部 URL (`http://` / `https://` / `//`) はフェッチせず警告出力のうえスキップ
 *   - NULL バイトや `docs/` 外へのパストラバーサル（シンボリックリンク脱出含む）を拒否
 *   - 許可拡張子 (`.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`, `.svg`) のみ読み込み
 *   - 欠損画像でクラッシュさせず、参照元ファイルと解決先パスを警告出力
 */
async function embedImagesInHtml(html, mdFilePath, docsRealDir, stats) {
  const imgTagRegex = /<img\b[^>]*\bdata-md-src\s*=\s*"([^"]*)"[^>]*\/?>/gi;
  const matches = [...html.matchAll(imgTagRegex)];
  if (matches.length === 0) {
    return html;
  }

  const mdRelDisplay = toDisplayPath(mdFilePath);
  const replacements = await Promise.all(
    matches.map(async (match) => {
      const fullTag = match[0];
      const rawSrc = unescapeHtmlEntities(match[1]).trim();
      const altMatch = fullTag.match(/\balt\s*=\s*"([^"]*)"/i);
      const altText = altMatch ? unescapeHtmlEntities(altMatch[1]) : "";

      // 空パス
      if (!rawSrc) {
        console.warn(`[WARN] 画像パスが空です (参照元: ${mdRelDisplay})`);
        stats.missingImages += 1;
        return `<span class="img-notice img-missing">画像パスが空です</span>`;
      }

      // すでに data URI の場合はそのまま維持
      if (/^data:/i.test(rawSrc)) {
        return fullTag.replace(/\bdata-md-src\s*=\s*"[^"]*"/i, `src="${escapeHtml(rawSrc)}"`);
      }

      // 外部画像はオフライン方針のためフェッチせず安全にスキップ
      if (/^(https?:)?\/\//i.test(rawSrc)) {
        console.warn(
          `[WARN] 外部画像URLはオフライン方針のためスキップしました: ${rawSrc} (参照元: ${mdRelDisplay})`
        );
        stats.skippedExternalImages += 1;
        return `<span class="img-notice img-skipped">外部画像（オフライン出力のため省略）: ${escapeHtml(
          altText || rawSrc
        )}</span>`;
      }

      // クエリ文字列・フラグメント除去と URL デコード（日本語ファイル名対応）
      const strippedSrc = rawSrc.replace(/^<|>$/g, "").split(/[?#]/)[0];
      let decodedSrc = strippedSrc;
      try {
        decodedSrc = decodeURIComponent(strippedSrc);
      } catch {
        // 不正な % エンコードが含まれていてもクラッシュさせず元文字列で継続
        decodedSrc = strippedSrc;
      }

      // NULL バイト混入拒否
      if (decodedSrc.includes("\0")) {
        console.warn(
          `[WARN] 不正な文字を含む画像パスを拒否しました: ${rawSrc} (参照元: ${mdRelDisplay})`
        );
        stats.blockedImages += 1;
        return `<span class="img-notice img-blocked">不正な画像パスを拒否しました</span>`;
      }

      // 配置ディレクトリ基準で相対パスを解決し、`docs/` 配下に収まるか論理検証
      const resolvedPath = path.resolve(path.dirname(mdFilePath), decodedSrc);
      if (!isPathInside(DOCS_DIR, resolvedPath)) {
        console.warn(
          `[WARN] パストラバーサル防止のため docs/ 外の画像参照を拒否しました: "${rawSrc}" (参照元: ${mdRelDisplay})`
        );
        stats.blockedImages += 1;
        return `<span class="img-notice img-blocked">許可範囲外の画像参照をブロックしました: ${escapeHtml(
          rawSrc
        )}</span>`;
      }

      // 拡張子ホワイトリスト検証
      const ext = path.extname(resolvedPath).toLowerCase();
      const mimeType = ALLOWED_IMAGE_MIME[ext];
      if (!mimeType) {
        console.warn(
          `[WARN] 未対応の画像拡張子のためスキップしました (${ext || "拡張子なし"}): "${rawSrc}" (参照元: ${mdRelDisplay})`
        );
        stats.missingImages += 1;
        return `<span class="img-notice img-missing">未対応の画像形式です: ${escapeHtml(
          rawSrc
        )}</span>`;
      }

      // 存在確認・シンボリックリンク解決後の実パス再検証・読み込み
      try {
        const fileStat = await fs.stat(resolvedPath);
        if (!fileStat.isFile()) {
          throw new Error("対象が通常ファイルではありません");
        }

        const realImagePath = await fs.realpath(resolvedPath);
        if (!isPathInside(docsRealDir, realImagePath)) {
          console.warn(
            `[WARN] シンボリックリンク先が docs/ 外のため画像読み込みを拒否しました: "${rawSrc}" (参照元: ${mdRelDisplay})`
          );
          stats.blockedImages += 1;
          return `<span class="img-notice img-blocked">許可範囲外の画像参照をブロックしました</span>`;
        }

        const imageBuffer = await fs.readFile(realImagePath);
        const dataUri = `data:${mimeType};base64,${imageBuffer.toString("base64")}`;
        stats.embeddedImages += 1;
        return fullTag.replace(/\bdata-md-src\s*=\s*"[^"]*"/i, `src="${dataUri}"`);
      } catch {
        console.warn(
          `[WARN] 画像ファイルが見つかりません: "${rawSrc}" -> 解決先: ${toDisplayPath(
            resolvedPath
          )} (参照元: ${mdRelDisplay})`
        );
        stats.missingImages += 1;
        return `<span class="img-notice img-missing">画像が見つかりません: ${escapeHtml(
          rawSrc
        )}</span>`;
      }
    })
  );

  // マッチ位置を後ろから差し替えてオフセットずれを防ぐ
  let result = html;
  for (let i = matches.length - 1; i >= 0; i -= 1) {
    const match = matches[i];
    const start = match.index ?? 0;
    const end = start + match[0].length;
    result = result.slice(0, start) + replacements[i] + result.slice(end);
  }
  return result;
}

/**
 * 段落内に単独で置かれた画像（および直後のイタリックキャプション）を
 * `<figure class="doc-figure">` へ変換し、画像とキャプションの改ページ分断を防ぐ。
 */
function wrapStandaloneImagesInFigures(html) {
  return html.replace(
    /<p>\s*(<img\b[^>]*class="doc-image"[^>]*\/?>)(?:\s*<br\s*\/?>\s*<em>([\s\S]*?)<\/em>)?\s*<\/p>/gi,
    (_m, imgTag, captionHtml) => {
      if (captionHtml) {
        return `<figure class="doc-figure">${imgTag}<figcaption>${captionHtml}</figcaption></figure>`;
      }
      return `<figure class="doc-figure">${imgTag}</figure>`;
    }
  );
}

/**
 * ドキュメント間リンク・章内アンカーリンク (`data-md-href`) を統合 PDF 内の `#ID` へ解決する。
 * 統合対象外のローカルファイル参照は壊れたリンクにならないようプレーン装飾テキストへ整形する。
 */
function resolveInternalLinks(html, anchorLookup) {
  return html.replace(
    /<a\s+data-md-href="([^"]*)"\s+data-md-source="([^"]*)"([^>]*)>([\s\S]*?)<\/a>/gi,
    (_m, rawHrefEsc, sourceRelEsc, extraAttrs, labelHtml) => {
      const rawHref = unescapeHtmlEntities(rawHrefEsc).trim();
      const sourceRel = unescapeHtmlEntities(sourceRelEsc);

      if (!rawHref) {
        return `<span class="local-ref-text">${labelHtml}</span>`;
      }

      const hashIndex = rawHref.indexOf("#");
      const rawFilePart = hashIndex >= 0 ? rawHref.slice(0, hashIndex) : rawHref;
      const rawHashPart = hashIndex >= 0 ? rawHref.slice(hashIndex + 1) : "";

      let decodedFilePart = rawFilePart;
      let decodedHashPart = rawHashPart;
      try {
        decodedFilePart = decodeURIComponent(rawFilePart);
      } catch {
        // 無視して元文字列を使用
      }
      try {
        decodedHashPart = decodeURIComponent(rawHashPart);
      } catch {
        // 無視して元文字列を使用
      }

      // 参照先ドキュメントの正規化相対パスを決定
      let targetDocRel = sourceRel;
      if (decodedFilePart) {
        const sourceAbs = path.resolve(DOCS_DIR, sourceRel);
        const targetAbs = path.resolve(path.dirname(sourceAbs), decodedFilePart);
        if (!isPathInside(DOCS_DIR, targetAbs)) {
          return `<span class="local-ref-text">${labelHtml}</span>`;
        }
        targetDocRel = normalizeDocRelPath(targetAbs);
      }

      const targetDocKey = targetDocRel.toLowerCase();
      if (decodedHashPart) {
        const slug = slugifyHeading(decodedHashPart);
        const matchedHeadingId = anchorLookup.byDocAndSlug.get(`${targetDocKey}#${slug}`);
        if (matchedHeadingId) {
          return `<a href="#${escapeHtml(matchedHeadingId)}" class="internal-link"${extraAttrs}>${labelHtml}</a>`;
        }
      }

      const matchedDocStartId = anchorLookup.byDocPath.get(targetDocKey);
      if (matchedDocStartId) {
        return `<a href="#${escapeHtml(matchedDocStartId)}" class="internal-link"${extraAttrs}>${labelHtml}</a>`;
      }

      // 現在の PDF に含まれないローカル参照は壊れたリンクにせずクリーンに表示
      return `<span class="local-ref-text">${labelHtml}</span>`;
    }
  );
}

// ============================================================================
// 表紙・自動目次・完全オフライン HTML テンプレート生成
// ============================================================================

function buildCoverHtml({ spec, generatedAtJst, convertedDocs }) {
  const includedListItems = convertedDocs
    .map(
      (doc) =>
        `<li><span class="cover-doc-title">${escapeHtml(
          doc.docTitle
        )}</span><span class="cover-doc-path">${escapeHtml(`docs/${doc.docRelPath}`)}</span></li>`
    )
    .join("\n");

  return `
    <section class="cover-page" aria-label="表紙">
      <div class="cover-accent-bar"></div>
      <div class="cover-inner">
        <div class="cover-top">
          <div class="cover-badge">${escapeHtml(spec.coverBadge)}</div>
          <div class="cover-brand">Intervalis</div>
          <div class="cover-subtitle">${escapeHtml(spec.docTypeLabel)}</div>
          <p class="cover-description">${escapeHtml(spec.coverDescription)}</p>
        </div>

        <div class="cover-meta-card">
          <div class="cover-meta-grid">
            <div class="cover-meta-item">
              <div class="cover-meta-label">アプリケーション</div>
              <div class="cover-meta-value">Intervalis</div>
            </div>
            <div class="cover-meta-item">
              <div class="cover-meta-label">ドキュメント種別</div>
              <div class="cover-meta-value">${escapeHtml(spec.docTypeLabel)}</div>
            </div>
            <div class="cover-meta-item">
              <div class="cover-meta-label">対象バージョン</div>
              <div class="cover-meta-value">v${escapeHtml(spec.appVersion)}</div>
            </div>
            <div class="cover-meta-item">
              <div class="cover-meta-label">生成日時</div>
              <div class="cover-meta-value">${escapeHtml(generatedAtJst)}</div>
            </div>
          </div>

          <div class="cover-docs-block">
            <div class="cover-meta-label">収録ドキュメント（${convertedDocs.length} 件）</div>
            <ul class="cover-doc-list">
              ${includedListItems}
            </ul>
          </div>
        </div>

        <div class="cover-footer-note">
          <span>Intervalis Documentation Bundle</span>
          <span>A4 Portrait / Mobile &amp; Tablet Optimized</span>
        </div>
      </div>
    </section>
  `;
}

function buildTocHtml({ spec, headings }) {
  const filtered = headings.filter((h) => {
    if (h.depth > spec.tocMaxDepth) return false;
    if (h.depth === 1 && !spec.includeH1InToc) return false;
    return true;
  });

  const itemsHtml = filtered
    .map((h) => {
      const levelClass = `toc-level-${h.depth}`;
      return `<li class="toc-item ${levelClass}"><a href="#${escapeHtml(h.id)}">${escapeHtml(
        h.plainText
      )}</a></li>`;
    })
    .join("\n");

  return `
    <nav class="toc-page" aria-label="目次">
      <h1 class="toc-heading">目次</h1>
      <p class="toc-hint">各見出しをタップ／クリックすると該当セクションへジャンプできます。</p>
      <ol class="toc-list">
        ${itemsHtml}
      </ol>
    </nav>
  `;
}

/**
 * iPad / スマートフォン閲覧に最適化した完全オフライン CSS を含む HTML 全文を組み立てる。
 */
function buildFullHtml({ spec, generatedAtJst, convertedDocs, headings }) {
  const coverHtml = buildCoverHtml({ spec, generatedAtJst, convertedDocs });
  const tocHtml = buildTocHtml({ spec, headings });
  const cssHeaderText = escapeCssString(`Intervalis v${spec.appVersion}`);
  const cssFooterTitle = escapeCssString(spec.documentTitle);

  const bodySectionsHtml = convertedDocs
    .map((doc, idx) => {
      const breakClass = idx === 0 ? "doc-section doc-section-first" : "doc-section doc-section-next";
      return `<section id="${escapeHtml(doc.docSectionId)}" class="${breakClass}">\n${doc.html}\n</section>`;
    })
    .join("\n");

  return `<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(spec.documentTitle)}</title>
  <style>
    /* ======================================================================
       ページ設定（A4 縦・CSS Paged Media のマージンボックスで 2 ページ目以降のみ
       ヘッダー／フッター／ページ番号を描画し、表紙への見切れ・重なりを根本解消）
       ====================================================================== */
    @page {
      size: A4 portrait;
      margin: 15mm 12mm 15mm 12mm;

      @top-right {
        content: "${cssHeaderText}";
        font-family: "BIZ UDPGothic", "Yu Gothic UI", "Yu Gothic", "Meiryo", sans-serif;
        font-size: 7.5pt;
        color: #94a3b8;
        vertical-align: bottom;
        padding-bottom: 3.5mm;
      }

      @bottom-left {
        content: "${cssFooterTitle}";
        font-family: "BIZ UDPGothic", "Yu Gothic UI", "Yu Gothic", "Meiryo", sans-serif;
        font-size: 7.5pt;
        color: #64748b;
        vertical-align: top;
        padding-top: 3.5mm;
      }

      @bottom-right {
        content: counter(page) " / " counter(pages);
        font-family: "BIZ UDPGothic", "Yu Gothic UI", "Yu Gothic", "Meiryo", sans-serif;
        font-size: 7.5pt;
        color: #64748b;
        vertical-align: top;
        padding-top: 3.5mm;
      }
    }

    /* 表紙（1 ページ目）はフルブリード（margin: 0）にし、全マージンボックスを無効化して
       ヘッダー・フッター・ページ番号を一切表示しない */
    @page :first {
      size: A4 portrait;
      margin: 0;

      @top-left {
        content: none;
      }
      @top-center {
        content: none;
      }
      @top-right {
        content: none;
      }
      @bottom-left {
        content: none;
      }
      @bottom-center {
        content: none;
      }
      @bottom-right {
        content: none;
      }
    }

    * {
      box-sizing: border-box;
    }

    html,
    body {
      margin: 0;
      padding: 0;
      background: #ffffff;
      color: #1e293b;
      font-family: "BIZ UDPGothic", "Yu Gothic UI", "Yu Gothic", "Meiryo", sans-serif;
      font-size: 10.5pt;
      line-height: 1.7;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
      overflow-wrap: break-word;
    }

    /* ======================================================================
       表紙レイアウト（1ページぴったり収まる高さに制御）
       ====================================================================== */
    .cover-page {
      width: 210mm;
      height: 297mm;
      position: relative;
      display: flex;
      flex-direction: column;
      background: linear-gradient(165deg, #eef2ff 0%, #f8fafc 42%, #ffffff 100%);
      page-break-after: always;
      break-after: page;
      overflow: hidden;
    }

    .cover-accent-bar {
      height: 8mm;
      width: 100%;
      background: linear-gradient(90deg, #3730a3 0%, #4f46e5 55%, #6366f1 100%);
      flex-shrink: 0;
    }

    .cover-inner {
      flex: 1;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      padding: 20mm 18mm 16mm 18mm;
    }

    .cover-badge {
      display: inline-block;
      padding: 3.5pt 11pt;
      border-radius: 999px;
      background: #e0e7ff;
      color: #3730a3;
      font-size: 8.5pt;
      font-weight: 700;
      letter-spacing: 0.12em;
      margin-bottom: 14pt;
    }

    .cover-brand {
      font-size: 38pt;
      font-weight: 800;
      line-height: 1.15;
      color: #0f172a;
      letter-spacing: -0.02em;
      margin-bottom: 8pt;
    }

    .cover-subtitle {
      font-size: 17pt;
      font-weight: 700;
      color: #4338ca;
      margin-bottom: 14pt;
    }

    .cover-description {
      font-size: 11pt;
      line-height: 1.75;
      color: #475569;
      margin: 0;
      max-width: 160mm;
    }

    .cover-meta-card {
      background: #ffffff;
      border: 1px solid #cbd5e1;
      border-radius: 10px;
      padding: 16pt 18pt;
      box-shadow: 0 6px 20px rgba(15, 23, 42, 0.06);
    }

    .cover-meta-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 12pt 16pt;
      padding-bottom: 12pt;
      border-bottom: 1px solid #e2e8f0;
    }

    .cover-meta-label {
      font-size: 8.5pt;
      font-weight: 700;
      color: #64748b;
      margin-bottom: 3pt;
    }

    .cover-meta-value {
      font-size: 11pt;
      font-weight: 700;
      color: #0f172a;
    }

    .cover-docs-block {
      margin-top: 12pt;
    }

    .cover-doc-list {
      list-style: none;
      margin: 6pt 0 0 0;
      padding: 0;
    }

    .cover-doc-list li {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      gap: 10pt;
      padding: 4.5pt 0;
      border-bottom: 1px dashed #e2e8f0;
      font-size: 9.5pt;
    }

    .cover-doc-list li:last-child {
      border-bottom: none;
    }

    .cover-doc-title {
      font-weight: 600;
      color: #1e293b;
    }

    .cover-doc-path {
      font-family: "Cascadia Code", "Consolas", "BIZ UDGothic", monospace;
      font-size: 8.2pt;
      color: #64748b;
      white-space: nowrap;
    }

    .cover-footer-note {
      display: flex;
      justify-content: space-between;
      font-size: 8.5pt;
      color: #64748b;
      border-top: 1px solid #e2e8f0;
      padding-top: 10pt;
    }

    /* ======================================================================
       自動目次（TOC）
       ====================================================================== */
    .toc-page {
      page-break-after: always;
      break-after: page;
    }

    .toc-heading {
      font-size: 18pt;
      font-weight: 700;
      color: #0f172a;
      margin: 0 0 6pt 0;
      padding-bottom: 6pt;
      border-bottom: 2.5px solid #4f46e5;
      break-after: avoid;
      page-break-after: avoid;
    }

    .toc-hint {
      font-size: 9pt;
      color: #64748b;
      margin: 0 0 12pt 0;
    }

    .toc-list {
      list-style: none;
      margin: 0;
      padding: 0;
    }

    .toc-item {
      margin: 0;
      line-height: 1.5;
    }

    .toc-item a {
      display: block;
      text-decoration: none;
      color: #1e293b;
      padding: 3pt 4pt;
      border-bottom: 1px dotted #e2e8f0;
    }

    .toc-level-1 {
      margin-top: 8pt;
    }

    .toc-level-1 a {
      font-size: 11pt;
      font-weight: 700;
      color: #3730a3;
      background: #f8fafc;
      border-bottom: 1px solid #cbd5e1;
      padding: 4.5pt 6pt;
      border-radius: 4px;
    }

    .toc-level-2 a {
      font-size: 10pt;
      font-weight: 600;
      padding-left: 10pt;
    }

    .toc-level-3 a {
      font-size: 9.2pt;
      color: #475569;
      padding-left: 22pt;
    }

    /* ======================================================================
       本文セクション・改ページ制御
       ====================================================================== */
    .doc-section-next {
      page-break-before: always;
      break-before: page;
    }

    h1,
    h2,
    h3,
    h4,
    h5,
    h6 {
      color: #0f172a;
      font-weight: 700;
      line-height: 1.35;
      break-after: avoid;
      page-break-after: avoid;
    }

    .doc-section h1 {
      font-size: 18pt;
      margin: 0 0 12pt 0;
      padding-bottom: 6pt;
      border-bottom: 2.5px solid #4f46e5;
    }

    .doc-section h2 {
      font-size: 13.5pt;
      margin: 20pt 0 9pt 0;
      padding: 3pt 0 4pt 9pt;
      border-left: 4px solid #4f46e5;
      border-bottom: 1px solid #e2e8f0;
    }

    .doc-section h3 {
      font-size: 11.5pt;
      margin: 14pt 0 6pt 0;
      color: #1e293b;
    }

    .doc-section h4 {
      font-size: 10.5pt;
      margin: 11pt 0 5pt 0;
      color: #334155;
    }

    p {
      margin: 0 0 8.5pt 0;
    }

    ul,
    ol {
      margin: 0 0 9pt 0;
      padding-left: 18pt;
    }

    li {
      margin-bottom: 3.5pt;
    }

    li > ul,
    li > ol {
      margin-top: 3pt;
      margin-bottom: 3pt;
    }

    hr {
      border: none;
      border-top: 1px solid #e2e8f0;
      margin: 14pt 0;
    }

    blockquote {
      margin: 10pt 0;
      padding: 8pt 12pt;
      border-left: 3.5px solid #4f46e5;
      background: #eef2ff;
      border-radius: 0 6px 6px 0;
      color: #1e293b;
      break-inside: avoid;
      page-break-inside: avoid;
    }

    blockquote p:last-child {
      margin-bottom: 0;
    }

    a.internal-link {
      color: #4338ca;
      text-decoration: underline;
      text-underline-offset: 2px;
    }

    a.external-link {
      color: #2563eb;
      text-decoration: underline;
      text-underline-offset: 2px;
      overflow-wrap: anywhere;
    }

    .local-ref-text {
      color: #334155;
      font-weight: 500;
    }

    /* ======================================================================
       コード・インラインコード（iPad / スマホでも右端が切れない折り返し設定）
       ====================================================================== */
    code {
      font-family: "Cascadia Code", "Consolas", "BIZ UDGothic", monospace;
      font-size: 0.88em;
      background: #f1f5f9;
      color: #0f172a;
      padding: 1pt 3.5pt;
      border-radius: 3px;
      border: 1px solid #e2e8f0;
      overflow-wrap: anywhere;
      word-break: break-word;
    }

    pre.code-block {
      background: #f8fafc;
      border: 1px solid #cbd5e1;
      border-left: 3px solid #6366f1;
      border-radius: 6px;
      padding: 9pt 11pt;
      margin: 10pt 0;
      font-family: "Cascadia Code", "Consolas", "BIZ UDGothic", monospace;
      font-size: 8.8pt;
      line-height: 1.55;
      white-space: pre-wrap;
      overflow-wrap: anywhere;
      word-break: break-word;
    }

    pre.code-block code {
      background: transparent;
      border: none;
      padding: 0;
      font-size: inherit;
    }

    /* ======================================================================
       テーブル（横はみ出し防止＋改ページ後の thead 自動繰り返し）
       ====================================================================== */
    table {
      width: 100%;
      border-collapse: collapse;
      margin: 10pt 0 12pt 0;
      font-size: 8.8pt;
      line-height: 1.5;
      overflow-wrap: anywhere;
      word-break: break-word;
    }

    thead {
      display: table-header-group;
    }

    tr {
      break-inside: avoid;
      page-break-inside: avoid;
    }

    th {
      background: #f1f5f9;
      color: #0f172a;
      font-weight: 700;
      border: 1px solid #cbd5e1;
      padding: 5.5pt 6.5pt;
      text-align: left;
      vertical-align: bottom;
    }

    td {
      border: 1px solid #cbd5e1;
      padding: 5pt 6.5pt;
      vertical-align: top;
    }

    tbody tr:nth-child(even) td {
      background: #f8fafc;
    }

    /* ======================================================================
       スクリーンショット画像（白紙上でダークモード UI が際立つ額縁スタイル）
       ====================================================================== */
    figure.doc-figure {
      margin: 12pt 0;
      padding: 0;
      text-align: center;
      break-inside: avoid;
      page-break-inside: avoid;
    }

    figure.doc-figure figcaption {
      margin-top: 6pt;
      font-size: 8.8pt;
      color: #475569;
      line-height: 1.45;
    }

    img.doc-image {
      display: block;
      margin: 0 auto;
      max-width: 100%;
      height: auto;
      max-height: 215mm;
      object-fit: contain;
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      box-shadow: 0 4px 12px rgba(15, 23, 42, 0.14);
      background: #0f172a;
      break-inside: avoid;
      page-break-inside: avoid;
    }

    .img-notice {
      display: inline-block;
      padding: 4pt 8pt;
      border-radius: 4px;
      font-size: 9pt;
      margin: 4pt 0;
    }

    .img-missing {
      background: #fef3c7;
      border: 1px solid #f59e0b;
      color: #92400e;
    }

    .img-skipped {
      background: #e0f2fe;
      border: 1px solid #38bdf8;
      color: #075985;
    }

    .img-blocked {
      background: #fee2e2;
      border: 1px solid #ef4444;
      color: #991b1b;
    }

    /* ======================================================================
       Mermaid 図コンテナ（途中改ページ防止・はみ出し防止）
       ====================================================================== */
    .mermaid-wrapper {
      margin: 12pt 0;
      padding: 8pt;
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      background: #ffffff;
      text-align: center;
      break-inside: avoid;
      page-break-inside: avoid;
      overflow: hidden;
    }

    .mermaid {
      display: block;
      width: 100%;
    }

    .mermaid svg {
      max-width: 100%;
      height: auto;
      display: block;
      margin: 0 auto;
    }

    .mermaid-error {
      text-align: left;
      padding: 8pt 10pt;
      background: #fef2f2;
      border: 1px solid #ef4444;
      border-radius: 6px;
      color: #991b1b;
      font-size: 9pt;
      white-space: pre-wrap;
    }
  </style>
</head>
<body>
  ${coverHtml}
  ${tocHtml}
  <main class="doc-body">
    ${bodySectionsHtml}
  </main>
</body>
</html>`;
}

// ============================================================================
// ヘッドレスブラウザ起動（Microsoft Edge 優先 → Google Chrome フォールバック）
// ============================================================================

async function launchBrowser() {
  const candidates = [
    { channel: "msedge", label: "Microsoft Edge" },
    { channel: "chrome", label: "Google Chrome" },
  ];
  const failures = [];

  for (const candidate of candidates) {
    try {
      const browser = await chromium.launch({
        channel: candidate.channel,
        headless: true,
        args: ["--disable-gpu", "--no-first-run", "--disable-extensions"],
      });
      return { browser, browserLabel: candidate.label };
    } catch (err) {
      failures.push(
        `${candidate.label} (channel: "${candidate.channel}"): ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    }
  }

  throw new Error(
    [
      "PDF 生成に利用可能なヘッドレスブラウザ（Microsoft Edge / Google Chrome）を起動できませんでした。",
      "Windows 標準の Microsoft Edge または Google Chrome をインストールしてから再実行してください。",
      "  - Microsoft Edge: https://www.microsoft.com/edge",
      "  - Google Chrome:  https://www.google.com/chrome/",
      "",
      "起動試行ログ:",
      ...failures.map((line) => `  - ${line}`),
    ].join("\n")
  );
}

// ============================================================================
// Mermaid オフライン描画・SVG 印刷最適化・PDF 出力
// ============================================================================

/**
 * ページ内の全 `.mermaid` ブロックをローカルの `mermaid.min.js` で描画し、
 * 描画完了待機・暗色 rect の印刷コントラスト補正・A4 収まりスケーリングを行う。
 */
async function renderMermaidDiagrams(page, expectedCount) {
  if (expectedCount === 0) {
    return { renderedCount: 0, errors: [] };
  }

  // mermaid.min.js 読み込み直後の自動レンダリング（startOnLoad 既定動作）を抑止し、
  // 日本語フォント＋ライトテーマ設定の mermaid.initialize() 後に確実に描画するため、
  // スクリプト注入の間だけ .mermaid クラスを一時退避する
  await page.evaluate(() => {
    for (const el of document.querySelectorAll("div.mermaid[data-mermaid-index]")) {
      el.classList.remove("mermaid");
      el.setAttribute("data-mermaid-pending", "true");
    }
  });

  // ローカルの node_modules/mermaid/dist/mermaid.min.js を注入（外部 CDN 不使用）
  await page.addScriptTag({ path: MERMAID_SCRIPT_PATH });

  return page.evaluate(async () => {
    const nodes = Array.from(document.querySelectorAll('div[data-mermaid-pending="true"]'));
    const errors = [];
    let renderedCount = 0;

    if (!window.mermaid) {
      return {
        renderedCount: 0,
        errors: [
          {
            index: 0,
            sourceFile: "(global)",
            message: "window.mermaid の読み込みに失敗しました。",
            preview: "",
          },
        ],
      };
    }

    const jpFont = '"BIZ UDPGothic", "Yu Gothic UI", "Yu Gothic", "Meiryo", sans-serif';
    window.mermaid.initialize({
      startOnLoad: false,
      theme: "default",
      securityLevel: "strict",
      fontFamily: jpFont,
      flowchart: {
        htmlLabels: true,
        useMaxWidth: true,
      },
      sequence: {
        useMaxWidth: true,
        wrap: true,
        actorFontFamily: jpFont,
        noteFontFamily: jpFont,
        messageFontFamily: jpFont,
      },
      er: {
        useMaxWidth: true,
      },
      class: {
        useMaxWidth: true,
      },
    });

    // 初期化完了後に .mermaid クラスを復元
    for (const el of nodes) {
      el.removeAttribute("data-mermaid-pending");
      el.classList.add("mermaid");
    }

    /**
     * CSS カラー文字列 (`rgb(r,g,b)` / `rgba(...)` / `#rrggbb`) から相対輝度 (0..1) を算出する。
     */
    const getColorLuminance = (colorStr) => {
      if (!colorStr) return null;
      const trimmed = colorStr.trim().toLowerCase();
      let r;
      let g;
      let b;

      const rgbMatch = trimmed.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
      if (rgbMatch) {
        r = Number(rgbMatch[1]);
        g = Number(rgbMatch[2]);
        b = Number(rgbMatch[3]);
      } else {
        const hexMatch = trimmed.match(/^#([0-9a-f]{6})$/);
        if (hexMatch) {
          r = parseInt(hexMatch[1].slice(0, 2), 16);
          g = parseInt(hexMatch[1].slice(2, 4), 16);
          b = parseInt(hexMatch[1].slice(4, 6), 16);
        } else {
          return null;
        }
      }
      return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    };

    // A4 印刷領域（横 186mm - パディング ≒ 672px、縦最大 220mm ≒ 831px @96dpi）
    const MAX_SVG_WIDTH_PX = 672;
    const MAX_SVG_HEIGHT_PX = 831;

    // 構文エラー箇所を確実に特定できるよう、1 ブロックずつ mermaid.run() を実行する
    for (const el of nodes) {
      const index = Number(el.getAttribute("data-mermaid-index") || "0");
      const sourceFile = el.getAttribute("data-source-file") || "(unknown)";
      const rawSource = (el.textContent || "").trim();

      try {
        await window.mermaid.run({
          nodes: [el],
          suppressErrors: false,
        });

        const svg = el.querySelector("svg");
        if (!svg) {
          throw new Error("SVG 要素が生成されませんでした。");
        }

        // 1) ダークテーマ前提で書かれた sequenceDiagram の `rect rgb(30, 41, 59)` 等を
        //    白紙印刷・ライトテーマでも黒文字がはっきり読める淡色ボックスへ自動補正する
        const seqRects = svg.querySelectorAll("rect.rect");
        for (const rect of seqRects) {
          const fill = rect.getAttribute("fill") || window.getComputedStyle(rect).fill;
          const lum = getColorLuminance(fill);
          if (lum !== null && lum < 0.35) {
            rect.setAttribute("fill", "rgba(241, 245, 249, 0.85)");
            rect.setAttribute("stroke", "#cbd5e1");
            rect.setAttribute("stroke-width", "1");
          }
        }

        // 2) SVG が A4 ページの幅・高さを超えてクリップや途中切れを起こさないよう比率維持で調整
        let vbW = 0;
        let vbH = 0;
        const viewBox = svg.getAttribute("viewBox");
        if (viewBox) {
          const parts = viewBox
            .trim()
            .split(/[\s,]+/)
            .map(Number);
          if (parts.length === 4 && parts[2] > 0 && parts[3] > 0) {
            vbW = parts[2];
            vbH = parts[3];
          }
        }
        if (vbW <= 0 || vbH <= 0) {
          const rect = svg.getBoundingClientRect();
          vbW = rect.width;
          vbH = rect.height;
        }

        if (vbW > 0 && vbH > 0) {
          const scale = Math.min(1, MAX_SVG_WIDTH_PX / vbW, MAX_SVG_HEIGHT_PX / vbH);
          const fittedW = Math.max(1, Math.round(vbW * scale));
          const fittedH = Math.max(1, Math.round(vbH * scale));
          svg.setAttribute("width", String(fittedW));
          svg.setAttribute("height", String(fittedH));
          svg.style.width = `${fittedW}px`;
          svg.style.height = "auto";
          svg.style.maxWidth = "100%";
          svg.style.maxHeight = `${MAX_SVG_HEIGHT_PX}px`;
        }

        renderedCount += 1;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        const preview = rawSource.split(/\r?\n/).slice(0, 4).join("\n");
        errors.push({ index, sourceFile, message, preview });

        // 構文エラー時は無音スキップせず、PDF 上にもエラー発生箇所を明示する
        el.innerHTML = "";
        const errBox = document.createElement("div");
        errBox.className = "mermaid-error";
        errBox.textContent = `[Mermaid 描画エラー #${index} (${sourceFile})]\n${message}`;
        el.appendChild(errBox);
      }
    }

    return { renderedCount, errors };
  });
}

/**
 * 生成済み PDF バイナリからページ数を概算抽出する（Chromium/Skia 出力形式向け）。
 */
function countPdfPages(pdfBuffer) {
  const latin1 = pdfBuffer.toString("latin1");
  const matches = latin1.match(/\/Type\s*\/Page\b(?!s)/g);
  return matches ? matches.length : 0;
}

/**
 * 1 本の PDF をメモリ上 HTML から生成して出力する。
 */
async function buildSinglePdf({ browser, spec, outputDir, docsRealDir, generatedAtJst }) {
  const startedAt = Date.now();
  const stats = {
    sourceFiles: spec.files.length,
    embeddedImages: 0,
    missingImages: 0,
    skippedExternalImages: 0,
    blockedImages: 0,
    mermaidBlocks: 0,
    mermaidRendered: 0,
    mermaidErrors: 0,
  };

  const anchorLookup = {
    byDocPath: new Map(),
    byDocAndSlug: new Map(),
  };
  const headings = [];
  const convertedDocs = [];

  for (let i = 0; i < spec.files.length; i += 1) {
    const converted = await convertMarkdownDocument({
      mdFilePath: spec.files[i],
      docsRealDir,
      anchorLookup,
      headings,
      stats,
      sectionIndex: i,
    });
    convertedDocs.push(converted);
  }

  // 全ドキュメントの見出しマップ確定後にドキュメント間リンクを解決する
  for (const doc of convertedDocs) {
    doc.html = resolveInternalLinks(doc.html, anchorLookup);
  }

  const fullHtml = buildFullHtml({
    spec,
    generatedAtJst,
    convertedDocs,
    headings,
  });

  const context = await browser.newContext({
    viewport: { width: 794, height: 1123 },
  });
  const page = await context.newPage();

  // 完全オフライン動作を保証するため、万一 http/https リクエストが発生しても即時遮断する
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^https?:\/\//i.test(url)) {
      console.warn(`[WARN] オフライン方針により外部通信を遮断しました: ${url}`);
      return route.abort();
    }
    return route.continue();
  });

  try {
    // 一時 HTML ファイルを残さずメモリ上から直接読み込む
    await page.setContent(fullHtml, { waitUntil: "domcontentloaded" });

    // Mermaid 図の描画・完了待機・印刷最適化
    const mermaidResult = await renderMermaidDiagrams(page, stats.mermaidBlocks);
    stats.mermaidRendered = mermaidResult.renderedCount;
    stats.mermaidErrors = mermaidResult.errors.length;

    if (mermaidResult.errors.length > 0) {
      for (const err of mermaidResult.errors) {
        console.error(
          [
            `[ERROR] Mermaid 構文/描画エラー (対象: docs/${err.sourceFile} / ブロック #${err.index})`,
            `  詳細: ${err.message}`,
            `  先頭抜粋:`,
            ...err.preview.split("\n").map((line) => `    ${line}`),
          ].join("\n")
        );
      }
    }

    // フォントおよび全 Base64 画像のデコード完了を確実に待機する
    await page.evaluate(async () => {
      if (document.fonts && document.fonts.ready) {
        await document.fonts.ready;
      }
      const imgs = Array.from(document.querySelectorAll("img"));
      await Promise.all(
        imgs.map(async (img) => {
          if (!img.complete) {
            await new Promise((resolve) => {
              img.addEventListener("load", resolve, { once: true });
              img.addEventListener("error", resolve, { once: true });
            });
          }
          if (typeof img.decode === "function") {
            try {
              await img.decode();
            } catch {
              // デコード例外でも PDF 生成自体は継続する
            }
          }
        })
      );
    });

    const outputPdfPath = path.join(outputDir, spec.outputFileName);

    // Playwright の displayHeaderFooter: true は @page :first { margin: 0 } を無視して
    // 1 ページ目（表紙）にもヘッダー／フッターを強制描画し下端で見切れ・重なりを起こすため、
    // displayHeaderFooter: false とし、CSS Paged Media の @page マージンボックスに一元化する。
    await page.pdf({
      path: outputPdfPath,
      format: "A4",
      preferCSSPageSize: true,
      printBackground: true,
      outline: true,
      tagged: true,
      displayHeaderFooter: false,
    });

    const pdfBuffer = await fs.readFile(outputPdfPath);
    const pageCount = countPdfPages(pdfBuffer);
    const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(2);

    return {
      outputPdfPath,
      fileSizeBytes: pdfBuffer.length,
      pageCount,
      elapsedSec,
      stats,
    };
  } finally {
    await context.close();
  }
}

// ============================================================================
// エントリポイント
// ============================================================================

async function main() {
  const targets = parseCliArgs(process.argv.slice(2));
  const outputDir = resolveOutputDir();

  // ローカル Mermaid スクリプトの存在を事前確認
  await assertFileExists(
    MERMAID_SCRIPT_PATH,
    "ローカル Mermaid (node_modules/mermaid/dist/mermaid.min.js)"
  );

  // package.json からアプリバージョンを自動取得
  const pkgRaw = await fs.readFile(PACKAGE_JSON_PATH, "utf8");
  const pkg = JSON.parse(pkgRaw);
  const appVersion = String(pkg.version || "0.0.0");

  // 出力先フォルダを自動作成
  await fs.mkdir(outputDir, { recursive: true });
  const docsRealDir = await fs.realpath(DOCS_DIR);
  const generatedAtJst = formatJstTimestamp(new Date());

  console.log("=== Intervalis ドキュメント PDF 生成 ===");
  console.log(`バージョン : v${appVersion}`);
  console.log(`生成日時   : ${generatedAtJst}`);
  console.log(`出力先     : ${toDisplayPath(outputDir)}`);
  console.log(`生成対象   : ${targets.join(", ")}`);

  const { browser, browserLabel } = await launchBrowser();
  console.log(`ブラウザ   : ${browserLabel} (headless / offline)`);
  console.log("");

  let hasMermaidError = false;
  try {
    for (const target of targets) {
      const spec = await collectSourceDocuments(target, appVersion);
      console.log(`▶ 生成中: ${spec.outputFileName} (${spec.files.length} ファイル)...`);

      const result = await buildSinglePdf({
        browser,
        spec,
        outputDir,
        docsRealDir,
        generatedAtJst,
      });

      const { stats } = result;
      if (stats.mermaidErrors > 0) {
        hasMermaidError = true;
      }

      console.log(`  ✓ 出力完了   : ${toDisplayPath(result.outputPdfPath)}`);
      console.log(`    サイズ     : ${formatFileSize(result.fileSizeBytes)}`);
      console.log(`    ページ数   : ${result.pageCount} ページ`);
      console.log(
        `    画像埋め込み: ${stats.embeddedImages} 件` +
          (stats.missingImages > 0 ? ` (欠損 ${stats.missingImages} 件)` : "") +
          (stats.skippedExternalImages > 0
            ? ` (外部スキップ ${stats.skippedExternalImages} 件)`
            : "") +
          (stats.blockedImages > 0 ? ` (ブロック ${stats.blockedImages} 件)` : "")
      );
      console.log(
        `    Mermaid 描画: ${stats.mermaidRendered} / ${stats.mermaidBlocks} 件` +
          (stats.mermaidErrors > 0 ? ` (エラー ${stats.mermaidErrors} 件)` : "")
      );
      console.log(`    処理時間   : ${result.elapsedSec} 秒`);
      console.log("");
    }
  } finally {
    await browser.close();
  }

  if (hasMermaidError) {
    console.error("[ERROR] 一部の Mermaid 図で描画エラーが発生しました。上記ログを確認してください。");
    process.exitCode = 1;
    return;
  }

  console.log("すべての PDF 生成が正常に完了しました。");
}

main().catch((err) => {
  console.error(`[ERROR] PDF 生成に失敗しました:\n${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
