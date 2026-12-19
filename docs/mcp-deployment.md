# 紫微斗數遠端 MCP Server 部署與驗證指南（Cloudflare Workers）

本專案已提供可部署於 **Cloudflare Workers** 的遠端 MCP Server（`ziwei-doushu`），採用 **MCP Streamable HTTP** 傳輸協定，對外端點為：

```text
https://ziwei-doushu.<account>.workers.dev/mcp
```

可直接作為 **Gemini 網頁版自訂 MCP 連接器**、MCP Inspector 或其他支援 Streamable HTTP 的 MCP 客戶端後端。

---

## 一、端點與工具總覽

| 路徑 | 方法 | 說明 |
|---|---|---|
| `/mcp` | `POST`, `GET`, `DELETE`, `OPTIONS` | MCP Streamable HTTP 單一端點（支援 stateless / 2025 & 2026 規範） |
| `/health` | `GET` | 健康檢查與版本資訊（免驗證） |
| `/.well-known/oauth-protected-resource` | `GET` | RFC 9728 OAuth 2.1 Protected Resource Metadata（僅 `AUTH_MODE=oauth` 啟用） |

### 已註冊的 6 個核心 MCP Tools（含完整 `inputSchema` / `outputSchema` 與 `structuredContent`）
1. `ziwei_generate_chart` — 紫微斗數排盤（支援公曆／農曆、城市經度真太陽時校正、中國夏令時調整、晚子時／閏月策略）
2. `ziwei_analyze_patterns` — 古籍正格與《紫微斗數全書》定貴／定富／定貧／定雜嚴格判格
3. `ziwei_query_yunxian` — 運限（大限／童限／流年命宮）與本命／大限／流年／流月／流日／流時四化落宮
4. `ziwei_compare_charts` — 雙人合盤對照（夫妻宮／命宮／福德宮／官祿宮、雙向四化飛入、斷語參考）
5. `ziwei_convert_calendar` — 公曆⇄農曆換算、閏月與夏令時判斷、城市經度查詢與真太陽時試算
6. `ziwei_search_classics` — 古籍原典（《骨髓賦》《紫微斗數全集》《紫微斗數全書》）、倪海廈三紀與十四主星夫妻宮斷語檢索

---

## 二、安全性與驗證設定（環境變數／Secrets）

預設 `wrangler.jsonc` 設定 `AUTH_MODE = "none"`，以便 **Gemini 網頁版自訂連接器**（僅支援免驗證或完整 OAuth 2.1，不支援靜態 Bearer Header）可直接連線使用這 6 個只讀計算與古籍查詢工具。如需啟用驗證，可隨時透過環境變數切換為 `"bearer"` 或 `"oauth"`（**請勿把任何金鑰寫死在程式碼或 `wrangler.jsonc`**）。

### 方案 A：Bearer Token 模式（預設，適合 Gemini 自訂連接器與個人／團隊部署）
1. 產生高強度隨機 Token（例如 32 bytes hex）：
   ```bash
   openssl rand -hex 32
   ```
2. 寫入 Cloudflare Workers Secret：
   ```bash
   npx wrangler secret put MCP_BEARER_TOKEN
   ```
3. （選用）無停機輪換金鑰時，可設定逗號分隔多組 Token：
   ```bash
   npx wrangler secret put MCP_BEARER_TOKENS
   ```

### 方案 B：OAuth 2.1 Resource Server 模式
將 `wrangler.jsonc` 的 `vars.AUTH_MODE` 改為 `"oauth"`，並設定非機密參數：
- `MCP_RESOURCE_URL`：例如 `https://ziwei-doushu-mcp.<account>.workers.dev`
- `OAUTH_ISSUER`：Authorization Server Issuer URL
- `OAUTH_AUDIENCE`：預期 JWT `aud`（通常為 `https://ziwei-doushu-mcp.<account>.workers.dev/mcp`）
- `OAUTH_REQUIRED_SCOPE`：（選填）空白分隔所需 scope，例如 `mcp:read`
- 驗證方式二擇一：
  - **JWKS 非對稱 JWT（RS256/ES256）**：設定 `OAUTH_JWKS_URL`
  - **RFC 7662 Token Introspection**：設定 `OAUTH_INTROSPECTION_URL`，並透過 `wrangler secret put OAUTH_CLIENT_ID` 與 `wrangler secret put OAUTH_CLIENT_SECRET` 注入憑證

### 方案 C：開放模式（僅建議本機除錯或公開只讀展示）
在 `.dev.vars` 或 Cloudflare Dashboard 將 `AUTH_MODE` 設為 `"none"`。

### CORS 與自訂網域
- `CORS_ALLOWED_ORIGINS`：預設 `"*"`，上線後可收斂為逗號分隔白名單（例如 `https://gemini.google.com,https://aistudio.google.com`）。
- `ALLOWED_HOSTNAMES`：（選填）綁定自訂網域時填入允許的 `Host` 清單。

---

## 三、部署方式

### 1. 本機手動部署（Wrangler CLI）
```bash
npm ci
npx wrangler login
npx wrangler secret put MCP_BEARER_TOKEN
npm run mcp:deploy
```

### 2. GitHub Actions 自動部署（已內建 `.github/workflows/deploy-mcp.yml`）
在 GitHub Repository 的 **Settings → Secrets and variables → Actions** 新增兩組 Secrets：
- `CLOUDFLARE_API_TOKEN`（具備 `Workers Scripts: Edit` 權限）
- `CLOUDFLARE_ACCOUNT_ID`（Cloudflare Dashboard 右側 Account ID）

推送到 `main`（當 `mcp/**`、`lib/**`、`wrangler.jsonc` 等檔案異動時）或手動觸發 **Deploy MCP Worker** Workflow 即可自動完成型別檢查、整合測試與部署。
> 首次部署後，記得在 Cloudflare Dashboard（或透過 `npx wrangler secret put MCP_BEARER_TOKEN`）設定 `MCP_BEARER_TOKEN`。

### 3. Cloudflare Workers Git 整合（免自行維護 CI Token）
1. 登入 Cloudflare Dashboard → **Compute (Workers) → Workers & Pages → Create → Import a repository**。
2. 連接此 GitHub Repo（`ziwei-doushu`）。
3. 設定：
   - **Project / Worker name**：`ziwei-doushu-mcp`（與 `wrangler.jsonc` 一致）
   - **Build command**：`npm ci --no-audit --no-fund && npm run mcp:typecheck && npm run mcp:test`
   - **Deploy command**：`npx wrangler deploy`
   - **Node version**：`22`
4. 於 Worker 的 **Settings → Variables and Secrets** 新增 Secret `MCP_BEARER_TOKEN`（或切換 `AUTH_MODE`）。

---

## 四、本機開發與 MCP Inspector 測試

### 1. 建立本機 Secrets 並啟動 Worker
```bash
cp .dev.vars.example .dev.vars
# 編輯 .dev.vars（預設 MCP_BEARER_TOKEN=dev-local-secret-change-me）
npm run mcp:dev
```
啟動後預設監聽 `http://127.0.0.1:8787/mcp`。

### 2. 使用 MCP Inspector 連線測試
```bash
npx @modelcontextprotocol/inspector
```
在瀏覽器開啟 Inspector UI 後設定：
- **Transport Type**：`Streamable HTTP`
- **URL**：`http://127.0.0.1:8787/mcp`（或部署後 `https://ziwei-doushu-mcp.<account>.workers.dev/mcp`）
- **Authentication / Custom Header**：新增 `Authorization: Bearer dev-local-secret-change-me`（替換成實際 Token）
- 點擊 **Connect** → 切到 **Tools** 分頁執行 `ziwei_generate_chart`、`ziwei_analyze_patterns` 等工具，確認 `structuredContent` 與 JSON 輸出正確。

### 3. 在 Gemini 客戶端設定自訂 MCP 連接器
- **Server URL**：`https://ziwei-doushu-mcp.<account>.workers.dev/mcp`
- **Transport**：`Streamable HTTP`
- **Auth**：選擇 Bearer Token（填入 `MCP_BEARER_TOKEN`），或切換 `AUTH_MODE=oauth` 後使用 OAuth 2.1 自動探索。

---

## 五、部署後 `curl` 連線檢查步驟

先設定環境變數（請替換為實際 Worker URL 與 Token）：
```bash
export MCP_URL="https://ziwei-doushu-mcp.<account>.workers.dev"
export MCP_TOKEN="<your-mcp-bearer-token>"
```

### 1. 健康檢查（預期 HTTP 200）
```bash
curl -sS "$MCP_URL/health" | jq .
```

### 2. 未帶憑證檢查（預期 HTTP 401 + `WWW-Authenticate: Bearer`）
```bash
curl -i -sS -X POST "$MCP_URL/mcp" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'
```

### 3. MCP `initialize` 握手檢查
```bash
curl -sS -X POST "$MCP_URL/mcp" \
  -H "Authorization: Bearer $MCP_TOKEN" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{
    "jsonrpc": "2.0",
    "id": 1,
    "method": "initialize",
    "params": {
      "protocolVersion": "2025-03-26",
      "capabilities": {},
      "clientInfo": { "name": "curl-check", "version": "1.0.0" }
    }
  }'
```

### 4. 查詢工具清單 `tools/list`
```bash
curl -sS -X POST "$MCP_URL/mcp" \
  -H "Authorization: Bearer $MCP_TOKEN" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}'
```

### 5. 呼叫核心工具 `ziwei_generate_chart`
```bash
curl -sS -X POST "$MCP_URL/mcp" \
  -H "Authorization: Bearer $MCP_TOKEN" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{
    "jsonrpc": "2.0",
    "id": 3,
    "method": "tools/call",
    "params": {
      "name": "ziwei_generate_chart",
      "arguments": {
        "year": 1990,
        "month": 5,
        "day": 15,
        "gender": "male",
        "clockHour": 14,
        "clockMinute": 30,
        "city": "台北",
        "includePatterns": true
      }
    }
  }'
```
