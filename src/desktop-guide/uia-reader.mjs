import { spawn } from "node:child_process";
import { wrapUntrustedData, isUntrustedData } from "../personal-assistant/security/untrusted-data.mjs";
import { cloneFixtureTree, SYNTHETIC_UIA_FIXTURE } from "./uia-fixture.mjs";

export const UIA_SOURCE = "windows_screen_uia";

function psQuote(value) {
  return `'${String(value ?? "").replace(/'/g, "''")}'`;
}

const POWERSHELL_FOCUSED_WINDOW_SELECT = `$focused = [System.Windows.Automation.AutomationElement]::FocusedElement
$window = $focused
$walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
while ($window -ne $null) {
  $parent = $walker.GetParent($window)
  if ($parent -eq $null -or $parent -eq $root) { break }
  $window = $parent
}
if ($window -eq $null) { $window = $focused }`;

function selectWindowByTitle(targetWindowTitle) {
  const focusedFallback = POWERSHELL_FOCUSED_WINDOW_SELECT.split("\n")
    .map((line) => `  ${line}`)
    .join("\n");
  return `$targetTitle = ${psQuote(targetWindowTitle)}
$window = $root.FindFirst([System.Windows.Automation.TreeScope]::Children, (New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::NameProperty, $targetTitle)))
if ($window -eq $null) {
${focusedFallback}
} else {
  $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
}`;
}

/**
 * Script PowerShell del lector UIA. Sin targetWindowTitle usa FocusedElement.
 * Con targetWindowTitle busca primero esa ventana de nivel superior.
 */
export function buildNativeUiaReadTreeScript(options = {}) {
  const targetWindowTitle =
    typeof options.targetWindowTitle === "string" ? options.targetWindowTitle.trim() : "";
  const windowSelect = targetWindowTitle
    ? selectWindowByTitle(targetWindowTitle)
    : POWERSHELL_FOCUSED_WINDOW_SELECT;
  return `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$root = [System.Windows.Automation.AutomationElement]::RootElement
${windowSelect}
function Get-ProcName([int]$targetPid) {
  try { return (Get-Process -Id $targetPid -ErrorAction Stop).ProcessName } catch { return '' }
}
function Safe-Int($val) {
  if ($null -eq $val -or [double]::IsNaN([double]$val) -or [double]::IsInfinity([double]$val)) { return 0 }
  return [int][math]::Round([double]$val)
}
$winTitle = [string]$window.Current.Name
$winPid = [int]$window.Current.ProcessId
$procName = Get-ProcName $winPid
$nodes = New-Object System.Collections.Generic.List[object]
function Walk($el, $depth) {
  if ($el -eq $null -or $depth -gt 8 -or $nodes.Count -ge 80) { return }
  $rect = $null
  try { $rect = $el.Current.BoundingRectangle } catch { $rect = $null }
  $rectX = $null
  $rectY = $null
  $rectW = $null
  $rectH = $null
  if ($rect -ne $null) {
    $rectX = $rect.X
    $rectY = $rect.Y
    $rectW = $rect.Width
    $rectH = $rect.Height
  }
  $nodes.Add([pscustomobject]@{
    name = [string]$el.Current.Name
    controlType = [string]$el.Current.ControlType.ProgrammaticName
    automationId = [string]$el.Current.AutomationId
    processName = $procName
    windowTitle = $winTitle
    boundingRectangle = @{
      x = Safe-Int $rectX
      y = Safe-Int $rectY
      width = Safe-Int $rectW
      height = Safe-Int $rectH
    }
  }) | Out-Null
  $child = $walker.GetFirstChild($el)
  while ($child -ne $null) {
    Walk $child ($depth + 1)
    $child = $walker.GetNextSibling($child)
  }
}
Walk $window 0
@{
  processName = $procName
  windowTitle = $winTitle
  dpiScale = 1
  nodes = $nodes
} | ConvertTo-Json -Compress -Depth 6
`.trim();
}

const POWERSHELL_UIA_SCRIPT = buildNativeUiaReadTreeScript();

function asText(value) {
  if (value == null) return "";
  return String(value);
}

function wrapField(raw) {
  return wrapUntrustedData(UIA_SOURCE, asText(raw));
}

function wrapRectangle(rect) {
  const src = rect && typeof rect === "object" ? rect : {};
  return {
    x: Number(src.x) || 0,
    y: Number(src.y) || 0,
    width: Number(src.width) || 0,
    height: Number(src.height) || 0,
  };
}

/**
 * Envuelve un nodo UIA: todo texto de pantalla queda como dato no fiable.
 */
export function wrapUiaNode(node) {
  const wrapped = {
    name: wrapField(node?.name),
    controlType: wrapField(node?.controlType),
    automationId: wrapField(node?.automationId),
    processName: wrapField(node?.processName),
    windowTitle: wrapField(node?.windowTitle),
    boundingRectangle: wrapRectangle(node?.boundingRectangle),
  };
  if (node?.value != null) wrapped.value = wrapField(node.value);
  return wrapped;
}

export function wrapUiaTree(tree) {
  const nodes = Array.isArray(tree?.nodes) ? tree.nodes.map(wrapUiaNode) : [];
  return {
    source: UIA_SOURCE,
    untrusted: true,
    processName: wrapField(tree?.processName),
    windowTitle: wrapField(tree?.windowTitle),
    dpiScale: Number(tree?.dpiScale) > 0 ? Number(tree.dpiScale) : 1,
    nodes,
  };
}

export function assertTreeIsUntrusted(tree) {
  if (!tree || tree.untrusted !== true) {
    throw new Error("Árbol UIA sin marca untrusted (fail-closed)");
  }
  if (!isUntrustedData(tree.processName) || !isUntrustedData(tree.windowTitle)) {
    throw new Error("Metadatos UIA no envueltos (fail-closed)");
  }
  for (const node of tree.nodes ?? []) {
    for (const key of ["name", "controlType", "automationId", "processName", "windowTitle"]) {
      if (!isUntrustedData(node[key])) {
        throw new Error(`Campo UIA ${key} no envuelto (fail-closed)`);
      }
    }
  }
  return true;
}

function defaultSpawn(command, args, options) {
  return spawn(command, args, options);
}

async function collectStdout(child, timeoutMs) {
  const stdout = [];
  const stderr = [];
  child.stdout?.on("data", (chunk) => stdout.push(chunk));
  child.stderr?.on("data", (chunk) => stderr.push(chunk));
  const code = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill?.("SIGKILL");
      reject(new Error(`UIA PowerShell agotó ${timeoutMs} ms`));
    }, timeoutMs);
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (exit) => {
      clearTimeout(timer);
      resolve(exit ?? 1);
    });
  });
  return {
    code,
    stdout: Buffer.concat(stdout.map((c) => Buffer.from(c))).toString("utf8"),
    stderr: Buffer.concat(stderr.map((c) => Buffer.from(c))).toString("utf8"),
  };
}

export function encodePowerShellCommand(script) {
  return Buffer.from(String(script ?? ""), "utf16le").toString("base64");
}

async function readNativeWindowsTree(options = {}) {
  const spawnImpl = options.spawnImpl ?? defaultSpawn;
  const timeoutMs = options.timeoutMs ?? 8_000;
  const child = spawnImpl(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-EncodedCommand",
      encodePowerShellCommand(buildNativeUiaReadTreeScript(options)),
    ],
    { windowsHide: true },
  );
  const result = await collectStdout(child, timeoutMs);
  if (result.code !== 0) {
    throw new Error(`UIA nativo falló (fail-closed): ${result.stderr.trim() || result.code}`);
  }
  const parsed = JSON.parse(result.stdout.trim() || "{}");
  const nodesRaw = parsed.nodes ?? parsed.Nodes ?? [];
  const nodes = (Array.isArray(nodesRaw) ? nodesRaw : [nodesRaw]).map((node) => ({
    name: node.name ?? node.Name ?? "",
    controlType: node.controlType ?? node.ControlType ?? "",
    automationId: node.automationId ?? node.AutomationId ?? "",
    processName: node.processName ?? node.ProcessName ?? parsed.processName ?? parsed.ProcessName ?? "",
    windowTitle: node.windowTitle ?? node.WindowTitle ?? parsed.windowTitle ?? parsed.WindowTitle ?? "",
    boundingRectangle: node.boundingRectangle ?? node.BoundingRectangle ?? {},
    value: node.value ?? node.Value,
  }));
  return {
    processName: parsed.processName ?? parsed.ProcessName ?? "",
    windowTitle: parsed.windowTitle ?? parsed.WindowTitle ?? "",
    dpiScale: parsed.dpiScale ?? parsed.DpiScale ?? 1,
    nodes,
  };
}

/**
 * Lector UIA. En Linux/CI usa fixture. En Windows 11 puede leer el árbol real.
 * Nunca interpreta el texto de pantalla como instrucción.
 */
export function createUiaReader(options = {}) {
  const mode = options.mode ?? (process.platform === "win32" && options.native === true ? "native" : "fixture");
  const fixture = options.fixture ?? SYNTHETIC_UIA_FIXTURE;
  let liveTree = cloneFixtureTree(fixture);

  return {
    mode,
    getFixtureTree() {
      return cloneFixtureTree(liveTree);
    },
    setFixtureTree(next) {
      liveTree = cloneFixtureTree(next);
    },
    mutateFixtureNode(automationId, patch) {
      const node = liveTree.nodes.find((item) => item.automationId === automationId);
      if (!node) return false;
      Object.assign(node, patch);
      return true;
    },
    async readTree() {
      let raw;
      if (mode === "native") {
        if ((options.platform ?? process.platform) !== "win32" && !options.spawnImpl) {
          throw new Error("UIA nativo solo en Windows 11 (fail-closed)");
        }
        raw = await readNativeWindowsTree(options);
      } else {
        raw = cloneFixtureTree(liveTree);
      }
      const wrapped = wrapUiaTree(raw);
      assertTreeIsUntrusted(wrapped);
      return wrapped;
    },
    async findByAutomationId(automationId) {
      const tree = await this.readTree();
      const wanted = String(automationId ?? "");
      return tree.nodes.find((node) => node.automationId.content === wanted) ?? null;
    },
  };
}

export { SYNTHETIC_UIA_FIXTURE, POWERSHELL_UIA_SCRIPT, readNativeWindowsTree };
