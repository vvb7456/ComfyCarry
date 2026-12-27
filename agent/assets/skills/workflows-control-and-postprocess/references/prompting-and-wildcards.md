# Prompting, Tag Library, Wildcards & Interrogation

Configure cross-architecture prompt syntax, ComfyUI token parsing, local Danbooru tag lookup and translation, dynamic wildcard expansion, and WD14 / visual image interrogation.

## 1. Prompting Regimes Across Panel Families

Match the prompt structure to the active `model_type` Text Encoder to prevent semantic drift or grid artifacts:

| Panel `model_type` Group | Prompt Regime | Recommended Ordering | Syntax Rules |
| :--- | :--- | :--- | :--- |
| `sd15`, `pony`, `illustrious`, `noobai`, `noobai_vpred`, `anima` | Comma-separated Danbooru tags | `quality/style → subject count & character → appearance & outfit → pose & expression → framing → environment & lighting` | Supports `(tag:1.2)` weights, `\(literal\)` escaping, and `embedding:<name>`. |
| `sdxl` | Hybrid tags + concise scene phrases | `core subject & style tags → appearance, outfit & pose → short natural-language scene, relationship & lighting clauses` | Combines precise tag triggers with short descriptive clauses; avoid adjective stuffing. |
| `flux1*`, `chroma`, `flux2*`, `zimage*`, `krea2*`, `qwen_image21`, `minimax_h3_image` | Natural-language prose | `subject, material & color → spatial placement & relationships → action → environment → lighting & palette → lens & style` | Write plain prose without `(word:1.5)` emphasis brackets; wrap rendered on-image text in ASCII double quotes `"..."` (or single quotes `'...'` on `minimax_h3_image`). |
| `wan22_i2v`, `wan22_t2v`, `wan22_5b`, `minimax_h3`, `minimax_h3_ref`, `ltx25`, `ltx25_distilled` | Temporal natural-language prose | `subject & setting → sequential motion progression → camera movement → lighting & soundscape` | Focus `i2v` prompts on motion and camera progression rather than re-describing static start-frame details. |

## 2. ComfyUI Prompt Syntax & Submission Rules

- **Parentheses-only attention weights**: ComfyUI parses only round parentheses for token weighting: `(tag)` applies 1.1×, `(tag:1.2)` applies 1.2×, and `(tag:0.8)` applies 0.8×. Square brackets `[tag]` and `+`/`-` suffixes are treated as literal text at weight `1.0`, while single curly braces `{tag}` without `|` are consumed by dynamic prompt expansion without changing token weight.
- **No emphasis weights on DiT prose models**: Avoid `(word:1.3)` weight syntax on `flux*`, `chroma`, `zimage*`, `krea2*`, `qwen_image21`, `minimax_h3*`, and `ltx25*`. LLM/T5/VLM Text Encoders treat emphasis syntax as noisy literals or over-amplify activations into color burn and grid artifacts; convey priority through word choice and sentence order instead.
- **Escape literal Danbooru parentheses**: Many character and copyright tags include parentheses, such as `hatsune_miku_(nt)` or `fate_(series)`. Always escape them with backslashes—`hatsune_miku_\(nt\)`, `fate_\(series\)`—so ComfyUI does not misparse the suffix as a weight group.
- **Textual Inversion embeddings**: Reference `.safetensors`, `.pt`, `.bin`, or `.ckpt` files placed in `{ComfyUI}/models/embeddings/` using `embedding:<name>` in positive or negative prompts. List installed embeddings via `gen_get_options(include_embeddings=true)` or `GET /api/generate/embeddings`.
- **Literal `BREAK` and `AND` behavior**: ComfyCarry passes prompts directly to ComfyUI `CLIPTextEncode`, which chunks long prompts automatically without splitting on `BREAK` or `AND`. Writing `BREAK` encodes the literal word `BREAK` into conditioning.
- **Frontend submission normalization**: Before calling `POST /api/generate/submit`, the Generate panel converts full-width CJK punctuation to ASCII equivalents by default. When optional underscore-to-space normalization is enabled by the user, `__wildcard__`, `embedding:...`, `<lora:...>`, and `${...}` tokens are protected from underscore replacement.

## 3. Local Danbooru Tag Library & Translation

Verify anime and general tags against the local SQLite prompt database via `prompt_library` instead of inventing unattested tag spellings.

- **Initialization check**: If `GET /api/prompt-library/status` reports `initialized: false`, `prompt_library` returns an empty payload with a hint. Ask the user to click **Tag Editor** in the Generate panel—or call `POST /api/prompt-library/init`—to import the database.
- **Prompt history**: Every panel generation automatically records the unexpanded positive and negative prompt template into local prompt history, retaining up to `500` non-favorite entries alongside user favorites.

| `prompt_library` Action | Required Params | Behavior & Limits |
| :--- | :--- | :--- |
| `autocomplete` | `q` (optional `limit` `1–50`, default `20`; HTTP API `1–100`) | Fuzzy-searches English tags and Chinese glosses across curated tags (prioritized) and Danbooru tags, ranked by match tier plus `log(hot + 1)`. Returns `text`, `desc`, `color`, `source`, `hot`, and `score`. |
| `tree` | None | Returns the 2-level category catalog with tag arrays replaced by `tag_count` to save context. |
| `tags` | `parent` (2nd-level subgroup ID from `tree`) | Returns `{id, text, translate, color, subgroup_id}` entries under that subgroup. |
| `resolve` | `texts` (string array, tool max `50`, HTTP API max `200`) | Matches space and underscore variants against local tables, returning `data: {input: {color, translate}}` plus `unresolved` for unknown tags without auto-correcting spelling. |

- **Translation service**: `POST /api/prompt-library/translate` accepts `{text, from?, to?, provider?}` across registered providers `local_db`, `bing`, `mymemory`, `youdao` (`1,000`-char cap), and `alibaba` (`5,000`-char cap). When `provider` is omitted, translation runs the fallback chain `local_db → bing → mymemory`, skipping empty or unchanged results. Single-word local lookup is exposed at `GET /api/prompt-library/translate/word?word=<term>`.

## 4. Dynamic Prompts & Wildcard Storage

Server-side prompt expansion runs at submission time before workflow construction, reading files under `{ComfyUI}/wildcards/` with live disk reload on every request.

| Wildcard Syntax | Example | Expansion Behavior |
| :--- | :--- | :--- |
| Uniform variants | `{red\|green\|blue}` | Picks 1 option uniformly at random. |
| Weighted variants | `{0.8::red\|0.1::green\|0.1::blue}` | Picks 1 option using explicit relative weights. |
| Multi-pick | `{2$$cat\|dog\|bird}` | Picks `N` distinct items and joins them. |
| File & subfolder lookup | `__hair_color__`, `__sdxl/quality__` | Picks 1 non-empty, non-`#` line from `wildcards/hair_color.txt` or `wildcards/sdxl/quality.txt`. |
| Variable binding | `${c=!{red\|blue}} ${c} dress` | Evaluates once and reuses `${c}` across the template. |
| Nested variants | `{a {big\|small} cat\|a {red\|blue} ball}` | Expands nested choice groups recursively. |

- **Seed determinism & safety caps**: Positive prompts expand with `seed` (random when `seed < 0`), while negative prompts expand with `seed + 1` when `seed >= 0`. Templates exceeding **`10,000`** characters or containing circular wildcard recursion safely catch the error and fall back to the raw unexpanded string; expanded text exceeding **`5,000`** characters is truncated at `5,000` characters.
- **`wildcard` tool boundaries**: Supports `list`, `read`, `save`, `rename`, `delete`, `create_folder`, and `delete_folder`. `list`, `read`, `rename`, and `delete` handle `.txt`, `.yaml`, `.yml`, and `.json` (`entries` counts non-empty, non-`#` lines in `.txt` files only and reports `0` for other formats). **`save` always writes `<name>.txt`** (one entry per line, auto-creating parent folders and rejecting `..`). `delete_folder` requires an empty directory (`HTTP 409` if non-empty).

## 5. Image Interrogation Workflows

Choose between Danbooru tag extraction and visual inspection based on the target model family:

1. **WD14 Tagger (`gen_interrogate_image`)**: Executes `LoadImage → WD14Tagger|pysssss` (backed by `POST /api/generate/interrogate` and `GET /api/generate/interrogate-result?prompt_id=...`) to extract comma-separated Danbooru tags. Ideal for `sd15`, `sdxl`, `pony`, `illustrious`, `noobai*`, and `anima`, or as structured tag seeds that you rewrite into natural-language prose.
2. **Direct vision inspection (`view_media`)**: The Generate panel has no standalone VLM captioning node. When running on a vision-capable Agent model, call `view_media` on the source image or sampled video frames to draft natural-language prompts directly for `flux*`, `chroma`, `zimage*`, `krea2*`, `qwen_image21`, `minimax_h3*`, `ltx25*`, and `wan22*`.

- **`gen_interrogate_image` constraints & tuning**:
  - `input_name` **must reside directly in `{ComfyUI}/input/` root**; paths containing `/` or `\` are rejected. Stage files from `output/`, `temp/`, or `attachment` first via `gen_media(action="copy_to_input")`.
  - Defaults: `model="wd-eva02-large-tagger-v3"` (auto-falls back to `wd-vit-tagger-v3` if only the lightweight pair is installed), `threshold=0.35`, `character_threshold=0.85`, `replace_underscore=true`, `wait_seconds=15`.
  - Raise `character_threshold` to `0.90–0.92` or pass `exclude_tags` when look-alike outfits trigger false character names.

### Official WD14 Tagger Whitelist (`{ComfyUI}/custom_nodes/ComfyUI-WD14-Tagger/models/`)

Each WD14 model requires **both** its `.onnx` weights and matching `.csv` label table (`GET /api/generate/tagger-models` verifies paired installation; both `.csv` files share the same SHA-256, so pass `filename` with `sha256` in `download_submit`):

| Model ID | Whitelist Filenames | Size | Notes |
| :--- | :--- | :--- | :--- |
| `wd-eva02-large-tagger-v3` | `wd-eva02-large-tagger-v3.onnx` + `wd-eva02-large-tagger-v3.csv` | `1.17 GiB` + `0.3 MiB` | Default; highest accuracy on anime characters, outfits, and fine props. |
| `wd-vit-tagger-v3` | `wd-vit-tagger-v3.onnx` + `wd-vit-tagger-v3.csv` | `0.35 GiB` + `0.3 MiB` | Lightweight ViT option for fast tagging or tight disk budgets. |
