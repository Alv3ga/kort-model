import { spawn } from "node:child_process";
import { extractPlainUiaIdentity } from "./uia-identity.mjs";

function psQuote(value) {
  return `'${String(value ?? "").replace(/'/g, "''")}'`;
}

async function runPowerShell(script, options = {}) {
  const spawnImpl = options.spawnImpl ?? spawn;
  const timeoutMs = options.timeoutMs ?? 8_000;
  const child = spawnImpl(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script],
    { windowsHide: true },
  );
  const stdout = [];
  const stderr = [];
  child.stdout?.on("data", (chunk) => stdout.push(chunk));
  child.stderr?.on("data", (chunk) => stderr.push(chunk));
  const code = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill?.("SIGKILL");
      reject(new Error("UIA actor timeout"));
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
  const out = Buffer.concat(stdout.map((c) => Buffer.from(c))).toString("utf8").trim();
  const err = Buffer.concat(stderr.map((c) => Buffer.from(c))).toString("utf8").trim();
  if (code !== 0) throw new Error(err || `UIA actor código ${code}`);
  return out;
}

export function buildNativeUiaReadValueScript(automationId) {
  return `
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$id = ${psQuote(automationId)}
$root = [System.Windows.Automation.AutomationElement]::RootElement
$cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::AutomationIdProperty, $id)
$el = $root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $cond)
if ($el -eq $null) { throw "missing" }
$vp = $null
if ($el.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$vp)) { $vp.Current.Value } else { $el.Current.Name }
`.trim();
}

export function buildNativeUiaSetValueScript(automationId, value) {
  return `
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$id = ${psQuote(automationId)}
$val = ${psQuote(value)}
$root = [System.Windows.Automation.AutomationElement]::RootElement
$cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::AutomationIdProperty, $id)
$el = $root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $cond)
if ($el -eq $null) { throw "missing" }
$vp = $el.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
$vp.SetValue($val)
"ok"
`.trim();
}

export function buildNativeUiaInvokeScript(automationId) {
  return `
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$id = ${psQuote(automationId)}
$root = [System.Windows.Automation.AutomationElement]::RootElement
$cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::AutomationIdProperty, $id)
$el = $root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $cond)
if ($el -eq $null) { throw "missing" }
$ip = $el.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
$ip.Invoke()
"ok"
`.trim();
}

/**
 * Actor UIA nativo acotado a allowlist de prueba. Solo Windows.
 */
export function createNativeUiaActor(options = {}) {
  const reader = options.reader;

  return {
    async readIdentity(automationId) {
      const node = await reader.findByAutomationId(automationId);
      return node ? extractPlainUiaIdentity(node) : null;
    },
    async readValue(automationId) {
      return runPowerShell(buildNativeUiaReadValueScript(automationId), options);
    },
    async setValue(automationId, value) {
      const out = await runPowerShell(buildNativeUiaSetValueScript(automationId, value), options);
      return out.includes("ok");
    },
    async invoke(automationId) {
      const out = await runPowerShell(buildNativeUiaInvokeScript(automationId), options);
      return out.includes("ok");
    },
  };
}

export const SYNTHETIC_WINDOW_PS = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$form = New-Object System.Windows.Forms.Form
$form.Text = "Kort prueba sintética"
$form.Width = 480
$form.Height = 320
$form.StartPosition = "CenterScreen"
$synthInput = New-Object System.Windows.Forms.TextBox
$synthInput.Left = 40
$synthInput.Top = 60
$synthInput.Width = 240
$synthInput.AccessibleName = "kort-synth-input"
$synthInput.Name = "kort-synth-input"
$status = New-Object System.Windows.Forms.Label
$status.Left = 40
$status.Top = 150
$status.Width = 300
$status.Text = "pendiente"
$status.Name = "kort-synth-status"
$btn = New-Object System.Windows.Forms.Button
$btn.Left = 40
$btn.Top = 100
$btn.Width = 120
$btn.Text = "Aplicar sintético"
$btn.Name = "kort-synth-apply"
$btn.Add_Click({ $status.Text = "aplicado:" + $synthInput.Text })
$form.Controls.Add($synthInput)
$form.Controls.Add($btn)
$form.Controls.Add($status)
[void]$form.ShowDialog()
`.trim();
