<script lang="ts">
  import { openUrl } from "@tauri-apps/plugin-opener";
  import { appStore } from "../stores/app.svelte";
  import { focusTrap } from "../utils/focusTrap";
  import Icon from "./Icon.svelte";

  type LoginMethod = "chatgpt" | "chatgptDeviceCode" | "apiKey" | "amazonBedrock";

  interface HookEntry {
    name?: string;
    event?: string;
    enabled?: boolean;
    command?: string;
  }

  interface AppEntry {
    id: string;
    name?: string;
    description?: string | null;
    isEnabled?: boolean;
  }

  interface MarketplacePluginSummary {
    id: string;
    name: string;
    version: string | null;
    installed: boolean;
    enabled: boolean;
    availability?: string;
    description?: string;
  }

  interface MarketplaceEntry {
    name: string;
    path: string | null;
    plugins: MarketplacePluginSummary[];
  }

  interface ExternalMigrationItem {
    itemType?: string;
    sourcePath?: string;
    description?: string;
    selected?: boolean;
  }

  let wasOpen = false;
  let busy = $state(false);
  let statusNotice = $state<string | null>(null);
  let statusIsError = $state(false);

  let loginMethod = $state<LoginMethod>("chatgpt");
  let apiKeyInput = $state("");
  let bedrockRegion = $state("us-east-1");
  let deviceCodeInfo = $state<{ verificationUri?: string; userCode?: string } | null>(null);
  let gatewayStatus = $state<unknown>(null);
  let workspaceMessages = $state<unknown[]>([]);

  let feedbackClass = $state("bug");
  let feedbackReason = $state("");
  let feedbackSavePath = $state("");
  let feedbackIncludeLogs = $state(true);

  let extraRootsInput = $state("");
  let hooksList = $state<HookEntry[]>([]);
  let appsAvailable = $state<AppEntry[]>([]);
  let appsInstalled = $state<AppEntry[]>([]);

  let marketplaces = $state<MarketplaceEntry[]>([]);
  let featuredIds = $state<string[]>([]);
  let newMarketplaceSource = $state("");
  let mcpToolTarget = $state<string | null>(null);
  let mcpToolName = $state("");
  let mcpToolArgs = $state("{}");
  let mcpToolOutput = $state<string | null>(null);

  let rawConfig = $state<Record<string, unknown> | null>(null);
  let configRequirements = $state<unknown>(null);
  let permissionProfiles = $state<unknown[]>([]);
  let providerCapabilities = $state<unknown>(null);
  let windowsSandboxStatus = $state<unknown>(null);
  let configKeyPath = $state("");
  let configValueJson = $state("");
  let externalMigrationSource = $state("claude");
  let detectedMigrations = $state<ExternalMigrationItem[]>([]);

  $effect(() => {
    if (appStore.hubOpen && !wasOpen) {
      statusNotice = null;
      statusIsError = false;
      void loadTabData(appStore.hubTab);
    }
    wasOpen = appStore.hubOpen;
  });

  function close(): void {
    appStore.hubOpen = false;
  }

  function setStatus(msg: string, isError = false): void {
    statusNotice = msg;
    statusIsError = isError;
  }

  function switchTab(tab: typeof appStore.hubTab): void {
    appStore.hubTab = tab;
    statusNotice = null;
    statusIsError = false;
    void loadTabData(tab);
  }

  async function loadTabData(tab: typeof appStore.hubTab): Promise<void> {
    busy = true;
    try {
      if (tab === "account") {
        await Promise.allSettled([
          appStore.refreshAccountAndUsage(),
          appStore.callRpc<{ messages?: unknown[] }>("account/workspaceMessages/read", {}).then((res) => {
            workspaceMessages = Array.isArray(res?.messages) ? res.messages : [];
          }),
          appStore.callRpc<unknown>("account/gatewayOAuth/credentialsStatus", {}).then((res) => {
            gatewayStatus = res;
          }),
        ]);
      } else if (tab === "skills") {
        await Promise.allSettled([
          appStore.refreshSkills(false),
          appStore.callRpc<{ data?: unknown[] }>("hooks/list", {}).then((res) => {
            hooksList = Array.isArray(res?.data) ? (res.data as HookEntry[]) : [];
          }),
          appStore.callRpc<{ data?: AppEntry[] }>("app/list", {}).then((res) => {
            appsAvailable = Array.isArray(res?.data) ? res.data : [];
          }),
          appStore.callRpc<{ data?: AppEntry[] }>("app/installed", {}).then((res) => {
            appsInstalled = Array.isArray(res?.data) ? res.data : [];
          }),
        ]);
      } else if (tab === "mcp") {
        await Promise.allSettled([
          appStore.refreshMcpServers(),
          appStore
            .callRpc<{ marketplaces?: MarketplaceEntry[]; featuredPluginIds?: string[] }>(
              "plugin/list",
              {
                cwds: appStore.settings.activeProject ? [appStore.settings.activeProject] : undefined,
                forceRefetch: false,
              },
            )
            .then((res) => {
              marketplaces = Array.isArray(res?.marketplaces) ? res.marketplaces : [];
              featuredIds = Array.isArray(res?.featuredPluginIds) ? res.featuredPluginIds : [];
            }),
        ]);
      } else if (tab === "config") {
        await Promise.allSettled([
          appStore.refreshExperimentalFeatures(),
          appStore
            .callRpc<{ config?: Record<string, unknown> }>("config/read", {
              cwd: appStore.settings.activeProject || undefined,
              includeLayers: false,
            })
            .then((res) => {
              rawConfig = res?.config ?? (res as unknown as Record<string, unknown>);
            }),
          appStore.callRpc<unknown>("configRequirements/read", {}).then((res) => {
            configRequirements = res;
          }),
          appStore.callRpc<{ profiles?: unknown[]; data?: unknown[] }>("permissionProfile/list", {}).then((res) => {
            permissionProfiles = Array.isArray(res?.profiles)
              ? res.profiles
              : Array.isArray(res?.data)
                ? res.data
                : [];
          }),
          appStore
            .callRpc<unknown>("modelProvider/capabilities/read", {
              model: appStore.selectedModel || undefined,
            })
            .then((res) => {
              providerCapabilities = res;
            }),
          appStore.callRpc<unknown>("windowsSandbox/readiness", {}).then((res) => {
            windowsSandboxStatus = res;
          }),
        ]);
      }
    } finally {
      busy = false;
    }
  }

  async function startLogin(): Promise<void> {
    busy = true;
    statusNotice = null;
    try {
      let params: Record<string, unknown>;
      if (loginMethod === "apiKey") {
        if (!apiKeyInput.trim()) {
          setStatus("Enter an API key first.", true);
          return;
        }
        params = { type: "apiKey", apiKey: apiKeyInput.trim() };
      } else if (loginMethod === "amazonBedrock") {
        if (!apiKeyInput.trim()) {
          setStatus("Enter Bedrock API key.", true);
          return;
        }
        params = { type: "amazonBedrock", apiKey: apiKeyInput.trim(), region: bedrockRegion.trim() || "us-east-1" };
      } else if (loginMethod === "chatgptDeviceCode") {
        params = { type: "chatgptDeviceCode" };
      } else {
        params = { type: "chatgpt", codexStreamlinedLogin: true };
      }

      const res = await appStore.callRpc<{
        type?: string;
        authUrl?: string;
        verificationUri?: string;
        userCode?: string;
        loginId?: string;
      }>("account/login/start", params);

      if (res?.authUrl) {
        await openUrl(res.authUrl);
        setStatus("Opened browser authentication flow.");
      } else if (res?.verificationUri || res?.userCode) {
        deviceCodeInfo = { verificationUri: res.verificationUri, userCode: res.userCode };
        if (res.verificationUri) {
          await openUrl(res.verificationUri);
        }
        setStatus("Enter device code in browser to complete login.");
      } else {
        setStatus("Account authentication updated.");
        apiKeyInput = "";
      }
      await loadTabData("account");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err), true);
    } finally {
      busy = false;
    }
  }

  async function logoutAccount(): Promise<void> {
    busy = true;
    try {
      await appStore.callRpc("account/logout", {});
      deviceCodeInfo = null;
      await loadTabData("account");
      setStatus("Signed out.");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err), true);
    } finally {
      busy = false;
    }
  }

  async function consumeResetCredit(): Promise<void> {
    busy = true;
    try {
      await appStore.callRpc("account/rateLimitResetCredit/consume", {});
      await loadTabData("account");
      setStatus("Requested rate limit reset credit.");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err), true);
    } finally {
      busy = false;
    }
  }

  async function submitFeedback(mode: "upload" | "save"): Promise<void> {
    if (!feedbackReason.trim() && mode === "upload") {
      setStatus("Describe the feedback or bug before uploading.", true);
      return;
    }
    if (mode === "save" && !feedbackSavePath.trim()) {
      setStatus("Specify an output .zip path for saving diagnostics.", true);
      return;
    }
    busy = true;
    try {
      if (mode === "upload") {
        await appStore.callRpc("feedback/upload", {
          classification: feedbackClass,
          reason: feedbackReason.trim() || null,
          threadId: appStore.activeThread?.summary.id ?? null,
          includeLogs: feedbackIncludeLogs,
        });
        feedbackReason = "";
        setStatus("Diagnostics uploaded.");
      } else {
        await appStore.callRpc("feedback/save", {
          savePath: feedbackSavePath.trim(),
          classification: feedbackClass,
          reason: feedbackReason.trim() || null,
          threadId: appStore.activeThread?.summary.id ?? null,
          includeLogs: feedbackIncludeLogs,
        });
        setStatus(`Diagnostics saved to ${feedbackSavePath.trim()}.`);
      }
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err), true);
    } finally {
      busy = false;
    }
  }

  async function applyExtraSkillRoots(): Promise<void> {
    const roots = extraRootsInput
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    busy = true;
    try {
      await appStore.callRpc("skills/extraRoots/set", { extraRoots: roots });
      await appStore.refreshSkills(true);
      setStatus(`Updated ${roots.length} extra skill root(s).`);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err), true);
    } finally {
      busy = false;
    }
  }

  async function loginMcpOAuth(name: string): Promise<void> {
    busy = true;
    try {
      const res = await appStore.callRpc<{ authUrl?: string }>("mcpServer/oauth/login", {
        name,
        threadId: appStore.activeThread?.summary.id ?? null,
      });
      if (res?.authUrl) {
        await openUrl(res.authUrl);
      }
      await appStore.refreshMcpServers();
      setStatus(`OAuth flow triggered for ${name}.`);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err), true);
    } finally {
      busy = false;
    }
  }

  async function runMcpTool(): Promise<void> {
    if (!mcpToolTarget || !mcpToolName.trim()) return;
    busy = true;
    mcpToolOutput = null;
    try {
      const parsedArgs = mcpToolArgs.trim() ? (JSON.parse(mcpToolArgs) as unknown) : {};
      const res = await appStore.callRpc<unknown>("mcpServer/tool/call", {
        server: mcpToolTarget,
        tool: mcpToolName.trim(),
        arguments: parsedArgs,
      });
      mcpToolOutput = JSON.stringify(res, null, 2);
      setStatus(`Executed ${mcpToolTarget}/${mcpToolName.trim()}.`);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err), true);
    } finally {
      busy = false;
    }
  }

  async function togglePluginInstall(
    marketplace: MarketplaceEntry,
    plugin: MarketplacePluginSummary,
  ): Promise<void> {
    busy = true;
    try {
      if (plugin.installed) {
        await appStore.callRpc("plugin/uninstall", { pluginId: plugin.id });
        setStatus(`Uninstalled ${plugin.name}.`);
      } else {
        await appStore.callRpc("plugin/install", {
          marketplacePath: marketplace.path,
          remoteMarketplaceName: marketplace.path ? null : marketplace.name,
          pluginName: plugin.name,
        });
        setStatus(`Installed ${plugin.name}.`);
      }
      await loadTabData("mcp");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err), true);
    } finally {
      busy = false;
    }
  }

  async function addMarketplace(): Promise<void> {
    const src = newMarketplaceSource.trim();
    if (!src) return;
    busy = true;
    try {
      await appStore.callRpc("marketplace/add", { source: src });
      newMarketplaceSource = "";
      await loadTabData("mcp");
      setStatus("Marketplace added.");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err), true);
    } finally {
      busy = false;
    }
  }

  async function upgradeMarketplaces(): Promise<void> {
    busy = true;
    try {
      await appStore.callRpc("marketplace/upgrade", {});
      await loadTabData("mcp");
      setStatus("Marketplaces upgraded.");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err), true);
    } finally {
      busy = false;
    }
  }

  async function writeConfigValue(): Promise<void> {
    const keyPath = configKeyPath.trim();
    if (!keyPath) {
      setStatus("Specify a config key path.", true);
      return;
    }
    busy = true;
    try {
      const value = JSON.parse(configValueJson || "null") as unknown;
      await appStore.callRpc("config/value/write", {
        keyPath,
        value,
        mergeStrategy: "upsert",
      });
      configKeyPath = "";
      configValueJson = "";
      await loadTabData("config");
      setStatus(`Updated ${keyPath}.`);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err), true);
    } finally {
      busy = false;
    }
  }

  async function detectExternalConfigs(): Promise<void> {
    busy = true;
    try {
      const res = await appStore.callRpc<{ migrationItems?: ExternalMigrationItem[]; items?: ExternalMigrationItem[] }>(
        "externalAgentConfig/detect",
        {
          includeHome: true,
          cwds: appStore.settings.activeProject ? [appStore.settings.activeProject] : null,
          migrationSource: externalMigrationSource,
        },
      );
      const list = res?.migrationItems ?? res?.items ?? [];
      detectedMigrations = list.map((item) => ({ ...item, selected: true }));
      setStatus(`Detected ${detectedMigrations.length} external item(s).`);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err), true);
    } finally {
      busy = false;
    }
  }

  async function importSelectedMigrations(): Promise<void> {
    const chosen = detectedMigrations.filter((item) => item.selected !== false);
    if (chosen.length === 0) return;
    busy = true;
    try {
      await appStore.callRpc("externalAgentConfig/import", {
        migrationItems: chosen,
        migrationSource: externalMigrationSource,
      });
      await loadTabData("config");
      setStatus(`Imported ${chosen.length} external item(s).`);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err), true);
    } finally {
      busy = false;
    }
  }
</script>

{#if appStore.hubOpen}
  <div class="modal-backdrop" role="presentation" onclick={close}>
    <div
      use:focusTrap={{ active: appStore.hubOpen, onEscape: close }}
      class="modal-panel hub-panel"
      role="dialog"
      tabindex="-1"
      aria-modal="true"
      aria-labelledby="hub-title"
      onclick={(e) => e.stopPropagation()}
      onkeydown={(e) => e.stopPropagation()}
    >
      <header class="hub-head">
        <div>
          <h2 id="hub-title">Codex Workspace Hub</h2>
          <p class="hub-sub">Account, skills, MCP servers, plugins, and runtime configuration</p>
        </div>
        <button type="button" class="btn-icon" aria-label="Close workspace hub" onclick={close}>
          <Icon name="close" size={16} />
        </button>
      </header>

      <nav class="hub-tabs" aria-label="Workspace hub sections">
        <button
          type="button"
          class="hub-tab"
          class:active={appStore.hubTab === "account"}
          onclick={() => switchTab("account")}
        >
          Account &amp; Usage
        </button>
        <button
          type="button"
          class="hub-tab"
          class:active={appStore.hubTab === "skills"}
          onclick={() => switchTab("skills")}
        >
          Skills &amp; Hooks
        </button>
        <button
          type="button"
          class="hub-tab"
          class:active={appStore.hubTab === "mcp"}
          onclick={() => switchTab("mcp")}
        >
          MCP &amp; Plugins
        </button>
        <button
          type="button"
          class="hub-tab"
          class:active={appStore.hubTab === "config"}
          onclick={() => switchTab("config")}
        >
          Config &amp; Features
        </button>
      </nav>

      {#if statusNotice}
        <div class="hub-notice" class:error={statusIsError}>
          <span>{statusNotice}</span>
          <button type="button" class="btn-ghost-xs" onclick={() => (statusNotice = null)}>Dismiss</button>
        </div>
      {/if}

      <div class="hub-body">
        {#if appStore.hubTab === "account"}
          <section class="hub-section">
            <div class="section-head">
              <h3>Authentication</h3>
              <div class="row-actions">
                <button type="button" class="btn-xs" disabled={busy} onclick={() => loadTabData("account")}>
                  <Icon name="refresh" size={12} />
                  <span>Refresh</span>
                </button>
                {#if appStore.status?.accountSummary?.authMode}
                  <button type="button" class="btn-xs" disabled={busy} onclick={logoutAccount}>
                    Sign out
                  </button>
                {/if}
              </div>
            </div>

            <div class="card-grid">
              <div class="info-card">
                <span class="info-label">Account</span>
                <span class="info-value">
                  {appStore.status?.accountSummary?.authMode
                    ? appStore.status.accountSummary.email ?? appStore.status.accountSummary.authMode
                    : "Signed out"}
                </span>
                {#if appStore.status?.accountSummary?.planType}
                  <span class="info-meta">Plan: {appStore.status.accountSummary.planType}</span>
                {/if}
              </div>

              <div class="info-card">
                <span class="info-label">Auth Mode</span>
                <span class="info-value">{appStore.status?.accountSummary?.authMode ?? "none"}</span>
                {#if gatewayStatus}
                  <span class="info-meta">Gateway OAuth active</span>
                {/if}
              </div>
            </div>

            <div class="form-row">
              <select class="hub-select" aria-label="Login method" bind:value={loginMethod}>
                <option value="chatgpt">ChatGPT Browser OAuth</option>
                <option value="chatgptDeviceCode">ChatGPT Device Code</option>
                <option value="apiKey">OpenAI API Key</option>
                <option value="amazonBedrock">Amazon Bedrock</option>
              </select>

              {#if loginMethod === "apiKey" || loginMethod === "amazonBedrock"}
                <input
                  type="password"
                  class="hub-input"
                  placeholder="API key"
                  bind:value={apiKeyInput}
                />
              {/if}

              {#if loginMethod === "amazonBedrock"}
                <input
                  type="text"
                  class="hub-input region-input"
                  placeholder="us-east-1"
                  bind:value={bedrockRegion}
                />
              {/if}

              <button type="button" class="btn-primary-xs" disabled={busy} onclick={startLogin}>
                Authenticate
              </button>
            </div>

            {#if deviceCodeInfo}
              <div class="mono-box">
                <div>Verification URI: {deviceCodeInfo.verificationUri ?? "n/a"}</div>
                <div>User Code: <strong>{deviceCodeInfo.userCode ?? "n/a"}</strong></div>
              </div>
            {/if}
          </section>

          <section class="hub-section">
            <div class="section-head">
              <h3>Rate Limits &amp; Token Usage</h3>
              <button type="button" class="btn-xs" disabled={busy} onclick={consumeResetCredit}>
                Consume Reset Credit
              </button>
            </div>

            <div class="card-grid">
              <div class="info-card">
                <span class="info-label">Rate Limits</span>
                <pre class="compact-json">{JSON.stringify(appStore.rateLimits ?? {}, null, 2)}</pre>
              </div>
              <div class="info-card">
                <span class="info-label">Account Usage</span>
                <pre class="compact-json">{JSON.stringify(appStore.accountUsage ?? {}, null, 2)}</pre>
              </div>
            </div>

            {#if workspaceMessages.length > 0}
              <details class="hub-details">
                <summary>Workspace Notices ({workspaceMessages.length})</summary>
                <pre class="compact-json">{JSON.stringify(workspaceMessages, null, 2)}</pre>
              </details>
            {/if}
          </section>

          <section class="hub-section">
            <h3>Diagnostics &amp; Feedback</h3>
            <div class="form-col">
              <div class="form-row">
                <select class="hub-select" aria-label="Feedback category" bind:value={feedbackClass}>
                  <option value="bug">Bug report</option>
                  <option value="bad_result">Quality issue</option>
                  <option value="other">General feedback</option>
                </select>
                <label class="inline-check">
                  <input type="checkbox" bind:checked={feedbackIncludeLogs} />
                  <span>Include session logs</span>
                </label>
              </div>
              <textarea
                rows="2"
                class="hub-textarea"
                placeholder="Describe expected vs actual behavior..."
                bind:value={feedbackReason}
              ></textarea>
              <div class="form-row">
                <input
                  type="text"
                  class="hub-input"
                  placeholder="Optional local .zip save path (for offline export)"
                  bind:value={feedbackSavePath}
                />
                <button type="button" class="btn-xs" disabled={busy} onclick={() => submitFeedback("save")}>
                  Save ZIP
                </button>
                <button type="button" class="btn-primary-xs" disabled={busy} onclick={() => submitFeedback("upload")}>
                  Upload Feedback
                </button>
              </div>
            </div>
          </section>

        {:else if appStore.hubTab === "skills"}
          <section class="hub-section">
            <div class="section-head">
              <h3>Skills ({appStore.skills.length})</h3>
              <button type="button" class="btn-xs" disabled={busy} onclick={() => appStore.refreshSkills(true)}>
                <Icon name="refresh" size={12} />
                <span>Force Reload</span>
              </button>
            </div>

            <div class="form-row">
              <input
                type="text"
                class="hub-input"
                placeholder="Extra skill roots (comma-separated paths)"
                bind:value={extraRootsInput}
              />
              <button type="button" class="btn-xs" disabled={busy} onclick={applyExtraSkillRoots}>
                Save Roots
              </button>
            </div>

            {#if appStore.skills.length === 0}
              <p class="empty-note">No skills discovered for the current workspace.</p>
            {:else}
              <div class="list-stack">
                {#each appStore.skills as skill (skill.path)}
                  <div class="list-row">
                    <div class="row-main">
                      <div class="row-title">
                        <span>{skill.name}</span>
                        <span class="scope-pill">{skill.scope}</span>
                      </div>
                      <div class="row-sub">{skill.shortDescription ?? skill.description}</div>
                      <div class="row-path">{skill.path}</div>
                    </div>
                    <button
                      type="button"
                      class="btn-xs"
                      class:active-pill={skill.enabled}
                      disabled={busy}
                      onclick={() => appStore.toggleSkill(skill.path, !skill.enabled)}
                    >
                      {skill.enabled ? "Enabled" : "Disabled"}
                    </button>
                  </div>
                {/each}
              </div>
            {/if}
          </section>

          <section class="hub-section">
            <h3>Hooks ({hooksList.length})</h3>
            {#if hooksList.length === 0}
              <p class="empty-note">No configured hooks detected.</p>
            {:else}
              <pre class="compact-json">{JSON.stringify(hooksList, null, 2)}</pre>
            {/if}
          </section>

          <section class="hub-section">
            <h3>Apps ({appsInstalled.length} installed / {appsAvailable.length} catalog)</h3>
            {#if appsAvailable.length === 0 && appsInstalled.length === 0}
              <p class="empty-note">No Codex Apps reported for this account.</p>
            {:else}
              <div class="list-stack">
                {#each [...appsInstalled, ...appsAvailable.filter((a) => !appsInstalled.some((i) => i.id === a.id))] as app (app.id)}
                  <div class="list-row">
                    <div class="row-main">
                      <div class="row-title">{app.name ?? app.id}</div>
                      {#if app.description}
                        <div class="row-sub">{app.description}</div>
                      {/if}
                    </div>
                    <span class="scope-pill">
                      {appsInstalled.some((i) => i.id === app.id) ? "Installed" : "Catalog"}
                    </span>
                  </div>
                {/each}
              </div>
            {/if}
          </section>

        {:else if appStore.hubTab === "mcp"}
          <section class="hub-section">
            <div class="section-head">
              <h3>MCP Servers ({appStore.mcpServers.length})</h3>
              <div class="row-actions">
                <button type="button" class="btn-xs" disabled={busy} onclick={() => appStore.reloadMcpServers()}>
                  Reload Config
                </button>
                <button type="button" class="btn-xs" disabled={busy} onclick={() => appStore.refreshMcpServers()}>
                  <Icon name="refresh" size={12} />
                </button>
              </div>
            </div>

            {#if appStore.mcpServers.length === 0}
              <p class="empty-note">No MCP servers configured in Codex config.</p>
            {:else}
              <div class="list-stack">
                {#each appStore.mcpServers as srv (srv.name)}
                  <div class="list-row">
                    <div class="row-main">
                      <div class="row-title">
                        <span>{srv.name}</span>
                        <span class="scope-pill">{srv.authStatus}</span>
                      </div>
                      <div class="row-sub">
                        {Object.keys(srv.tools).length} tool(s), {srv.resources.length} resource(s)
                      </div>
                    </div>
                    <div class="row-actions">
                      <button type="button" class="btn-xs" disabled={busy} onclick={() => loginMcpOAuth(srv.name)}>
                        OAuth Login
                      </button>
                      <button
                        type="button"
                        class="btn-xs"
                        onclick={() => {
                          mcpToolTarget = mcpToolTarget === srv.name ? null : srv.name;
                          mcpToolName = Object.keys(srv.tools)[0] ?? "";
                          mcpToolOutput = null;
                        }}
                      >
                        Invoke Tool
                      </button>
                    </div>
                  </div>
                {/each}
              </div>
            {/if}

            {#if mcpToolTarget}
              <div class="tool-runner">
                <div class="section-head">
                  <span class="info-label">Invoke MCP Tool on {mcpToolTarget}</span>
                  <button type="button" class="btn-ghost-xs" onclick={() => (mcpToolTarget = null)}>Close</button>
                </div>
                <div class="form-row">
                  <input type="text" class="hub-input" placeholder="Tool name" bind:value={mcpToolName} />
                  <button type="button" class="btn-primary-xs" disabled={busy} onclick={runMcpTool}>Run</button>
                </div>
                <textarea rows="3" class="hub-textarea mono" bind:value={mcpToolArgs}></textarea>
                {#if mcpToolOutput}
                  <pre class="compact-json">{mcpToolOutput}</pre>
                {/if}
              </div>
            {/if}
          </section>

          <section class="hub-section">
            <div class="section-head">
              <h3>Plugins &amp; Marketplaces</h3>
              <button type="button" class="btn-xs" disabled={busy} onclick={upgradeMarketplaces}>
                Upgrade All
              </button>
            </div>

            <div class="form-row">
              <input
                type="text"
                class="hub-input"
                placeholder="Marketplace URL or local repo path"
                bind:value={newMarketplaceSource}
              />
              <button type="button" class="btn-xs" disabled={busy} onclick={addMarketplace}>
                Add Marketplace
              </button>
            </div>

            {#if marketplaces.length === 0}
              <p class="empty-note">No plugin marketplaces loaded.</p>
            {:else}
              {#each marketplaces as market (market.name)}
                <details class="hub-details" open>
                  <summary>{market.name} ({market.plugins.length} plugins)</summary>
                  <div class="list-stack">
                    {#each market.plugins as plugin (plugin.id)}
                      <div class="list-row">
                        <div class="row-main">
                          <div class="row-title">
                            <span>{plugin.name}</span>
                            {#if plugin.version}
                              <span class="scope-pill">{plugin.version}</span>
                            {/if}
                            {#if featuredIds.includes(plugin.id)}
                              <span class="scope-pill">Featured</span>
                            {/if}
                          </div>
                          {#if plugin.description}
                            <div class="row-sub">{plugin.description}</div>
                          {/if}
                        </div>
                        <button
                          type="button"
                          class="btn-xs"
                          class:active-pill={plugin.installed}
                          disabled={busy}
                          onclick={() => togglePluginInstall(market, plugin)}
                        >
                          {plugin.installed ? "Uninstall" : "Install"}
                        </button>
                      </div>
                    {/each}
                  </div>
                </details>
              {/each}
            {/if}
          </section>

        {:else}
          <section class="hub-section">
            <div class="section-head">
              <h3>Experimental Features ({appStore.experimentalFeatures.length})</h3>
              <button type="button" class="btn-xs" disabled={busy} onclick={() => loadTabData("config")}>
                <Icon name="refresh" size={12} />
                <span>Refresh</span>
              </button>
            </div>

            {#if appStore.experimentalFeatures.length === 0}
              <p class="empty-note">No experimental flags reported.</p>
            {:else}
              <div class="list-stack">
                {#each appStore.experimentalFeatures as feat (feat.name)}
                  <div class="list-row">
                    <div class="row-main">
                      <div class="row-title">
                        <span>{feat.displayName ?? feat.name}</span>
                        <span class="scope-pill">{feat.stage}</span>
                      </div>
                      {#if feat.description}
                        <div class="row-sub">{feat.description}</div>
                      {/if}
                    </div>
                    <button
                      type="button"
                      class="btn-xs"
                      class:active-pill={feat.enabled}
                      disabled={busy}
                      onclick={() => appStore.setExperimentalFeature(feat.name, !feat.enabled)}
                    >
                      {feat.enabled ? "On" : "Off"}
                    </button>
                  </div>
                {/each}
              </div>
            {/if}
          </section>

          <section class="hub-section">
            <h3>Config Value Override</h3>
            <div class="form-row">
              <input
                type="text"
                class="hub-input"
                placeholder="Key path (e.g. model_reasoning_effort)"
                bind:value={configKeyPath}
              />
              <input
                type="text"
                class="hub-input"
                placeholder="JSON value (e.g. &quot;high&quot;)"
                bind:value={configValueJson}
              />
              <button type="button" class="btn-primary-xs" disabled={busy} onclick={writeConfigValue}>
                Write
              </button>
            </div>

            <details class="hub-details">
              <summary>Effective Config, Requirements, Profiles &amp; Sandbox</summary>
              <div class="card-grid">
                <div class="info-card">
                  <span class="info-label">config/read</span>
                  <pre class="compact-json">{JSON.stringify(rawConfig ?? {}, null, 2)}</pre>
                </div>
                <div class="info-card">
                  <span class="info-label">Requirements / Profiles / Capabilities</span>
                  <pre class="compact-json">
{JSON.stringify(
  {
    configRequirements,
    permissionProfiles,
    providerCapabilities,
    windowsSandboxStatus,
  },
  null,
  2,
)}
                  </pre>
                </div>
              </div>
            </details>
          </section>

          <section class="hub-section">
            <h3>External Agent Config Migration</h3>
            <div class="form-row">
              <select class="hub-select" aria-label="Migration source" bind:value={externalMigrationSource}>
                <option value="claude">Claude Code</option>
                <option value="cursor">Cursor</option>
                <option value="gemini">Gemini CLI</option>
              </select>
              <button type="button" class="btn-xs" disabled={busy} onclick={detectExternalConfigs}>
                Detect
              </button>
              {#if detectedMigrations.length > 0}
                <button type="button" class="btn-primary-xs" disabled={busy} onclick={importSelectedMigrations}>
                  Import ({detectedMigrations.filter((i) => i.selected !== false).length})
                </button>
              {/if}
            </div>
            {#if detectedMigrations.length > 0}
              <div class="list-stack">
                {#each detectedMigrations as item, idx (idx)}
                  <label class="list-row check-row">
                    <div class="row-main">
                      <div class="row-title">{item.itemType ?? "config"}</div>
                      <div class="row-sub">{item.description ?? item.sourcePath ?? "External config item"}</div>
                    </div>
                    <input type="checkbox" bind:checked={item.selected} />
                  </label>
                {/each}
              </div>
            {/if}
          </section>
        {/if}
      </div>
    </div>
  </div>
{/if}

<style>
  .hub-panel {
    width: min(760px, 92vw);
    max-height: 85vh;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  .hub-head {
    padding: 16px 20px 12px;
    border-bottom: 1px solid var(--border-subtle);
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
  }

  .hub-head h2 {
    margin: 0;
    font-size: var(--text-md);
    font-weight: 600;
  }

  .hub-sub {
    margin: 3px 0 0;
    font-size: var(--text-xs);
    color: var(--text-muted);
  }

  .hub-tabs {
    display: flex;
    gap: 4px;
    padding: 8px 20px;
    border-bottom: 1px solid var(--border-subtle);
    background: var(--bg-surface);
  }

  .hub-tab {
    padding: 6px 12px;
    border-radius: var(--radius-sm);
    font-size: var(--text-xs);
    font-weight: 500;
    color: var(--text-secondary);
    transition:
      background var(--dur-fast) var(--ease-out),
      color var(--dur-fast) var(--ease-out);
  }

  .hub-tab:hover {
    color: var(--text-primary);
    background: var(--bg-hover);
  }

  .hub-tab.active {
    background: var(--bg-active);
    color: var(--text-primary);
    border: 1px solid var(--border-default);
  }

  .hub-notice {
    margin: 10px 20px 0;
    padding: 8px 12px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong);
    background: var(--bg-elevated);
    font-size: var(--text-xs);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }

  .hub-notice.error {
    border-color: var(--text-secondary);
  }

  .hub-body {
    padding: 16px 20px 20px;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 20px;
  }

  .hub-section {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .hub-section h3 {
    margin: 0;
    font-size: var(--text-xs);
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--text-muted);
  }

  .section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .row-actions {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .card-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
    gap: 10px;
  }

  .info-card {
    padding: 10px 12px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border-subtle);
    background: var(--bg-elevated);
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }

  .info-label {
    font-size: 0.7rem;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--text-muted);
  }

  .info-value {
    font-size: var(--text-sm);
    font-weight: 500;
    color: var(--text-primary);
    overflow-wrap: anywhere;
  }

  .info-meta {
    font-size: var(--text-xs);
    color: var(--text-secondary);
  }

  .compact-json {
    margin: 4px 0 0;
    padding: 8px;
    border-radius: var(--radius-sm);
    background: var(--bg-code);
    border: 1px solid var(--border-subtle);
    font-family: var(--font-mono);
    font-size: 0.72rem;
    max-height: 180px;
    overflow: auto;
    color: var(--text-secondary);
    white-space: pre-wrap;
    word-break: break-word;
  }

  .form-row {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  .form-col {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .hub-select,
  .hub-input,
  .hub-textarea {
    padding: 6px 10px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-default);
    background: var(--bg-elevated);
    color: var(--text-primary);
    font-size: var(--text-xs);
  }

  .hub-input,
  .hub-textarea {
    flex: 1;
    min-width: 160px;
  }

  .region-input {
    flex: 0 0 110px;
    min-width: 90px;
  }

  .hub-textarea.mono {
    font-family: var(--font-mono);
  }

  .inline-check {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: var(--text-xs);
    color: var(--text-secondary);
  }

  .list-stack {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .list-row {
    padding: 9px 12px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-subtle);
    background: var(--bg-elevated);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }

  .check-row {
    cursor: pointer;
  }

  .row-main {
    min-width: 0;
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .row-title {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: var(--text-xs);
    font-weight: 500;
    color: var(--text-primary);
  }

  .row-sub {
    font-size: 0.72rem;
    color: var(--text-secondary);
    overflow-wrap: anywhere;
  }

  .row-path {
    font-family: var(--font-mono);
    font-size: 0.68rem;
    color: var(--text-muted);
    overflow-wrap: anywhere;
  }

  .scope-pill {
    padding: 1px 6px;
    border-radius: var(--radius-pill);
    border: 1px solid var(--border-subtle);
    font-size: 0.66rem;
    color: var(--text-muted);
    text-transform: uppercase;
  }

  .btn-xs,
  .btn-primary-xs,
  .btn-ghost-xs {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 5px 10px;
    border-radius: var(--radius-sm);
    font-size: var(--text-xs);
    font-weight: 500;
    white-space: nowrap;
    transition:
      background var(--dur-fast) var(--ease-out),
      border-color var(--dur-fast) var(--ease-out);
  }

  .btn-xs {
    border: 1px solid var(--border-default);
    background: var(--bg-surface);
    color: var(--text-secondary);
  }

  .btn-xs:hover:not(:disabled) {
    background: var(--bg-hover);
    color: var(--text-primary);
  }

  .btn-xs.active-pill {
    border-color: var(--border-strong);
    background: var(--bg-active);
    color: var(--text-primary);
  }

  .btn-primary-xs {
    background: var(--accent-solid);
    color: var(--text-inverse);
  }

  .btn-primary-xs:hover:not(:disabled) {
    background: var(--accent-solid-hover);
  }

  .btn-ghost-xs {
    color: var(--text-muted);
  }

  .btn-ghost-xs:hover {
    color: var(--text-primary);
  }

  .tool-runner {
    padding: 10px 12px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border-default);
    background: var(--bg-surface);
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .hub-details {
    border: 1px solid var(--border-subtle);
    border-radius: var(--radius-sm);
    padding: 8px 10px;
    background: var(--bg-surface);
  }

  .hub-details summary {
    cursor: pointer;
    font-size: var(--text-xs);
    font-weight: 500;
    color: var(--text-secondary);
  }

  .mono-box {
    padding: 8px 12px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-default);
    background: var(--bg-code);
    font-family: var(--font-mono);
    font-size: var(--text-xs);
  }

  .empty-note {
    margin: 0;
    font-size: var(--text-xs);
    color: var(--text-muted);
  }
</style>
