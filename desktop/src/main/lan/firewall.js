// Windows Firewall rule so the phone can reach the LAN server.
//
// The rule: inbound TCP on the server's port, Private networks only (home Wi-Fi),
// named "nicplayer LAN server". It is tied to the port, not to a program path,
// because the path to electron.exe changes once the app is packaged.
//
// - Checking needs no administrator rights (Get-NetFirewallRule can read rules).
// - Adding needs them: the app starts an elevated PowerShell, which shows one
//   Windows UAC prompt. The same command is shown in the UI to run by hand.
// - Gotcha: the first time a program listens, Windows may ask "Allow access?". If
//   that dialog is cancelled, Windows adds BLOCK rules for the program
//   (electron.exe, or nicplayer.exe once installed), and a block rule beats our
//   allow rule. The check reports those, and "Add firewall rule" turns them off in
//   the same elevated command. They are disabled, not deleted: a disabled rule
//   still exists, so Windows does not ask "Allow access?" again.
//   Verified on Windows 11 (Phase 8): the installed nicplayer.exe got two such
//   block rules (TCP and UDP) on its first start.
//
// PowerShell scripts are passed with -EncodedCommand (UTF-16LE, base64), so paths
// and quotes never need escaping on the command line.
// Verified on Windows 11: Get-NetFirewallApplicationFilter -Program matches paths
// regardless of upper/lower case; one check takes about 2 seconds.

import { runProcess } from '../process-utils.js';

export const FIREWALL_RULE_NAME = 'nicplayer LAN server';

// Exit code of the elevated helper when the user says No to the UAC prompt
// (Windows' ERROR_CANCELLED).
const USER_CANCELLED_EXIT_CODE = 1223;

function encodePowerShellCommand(scriptText) {
  return Buffer.from(scriptText, 'utf16le').toString('base64');
}

/** A string literal for PowerShell: single quotes, with ' doubled. */
function powerShellString(text) {
  return `'${text.replaceAll("'", "''")}'`;
}

function runPowerShell(scriptText, timeoutMs) {
  const powerShellArguments = [
    '-NoProfile',
    '-NonInteractive',
    '-ExecutionPolicy', 'Bypass',
    '-EncodedCommand', encodePowerShellCommand(scriptText),
  ];
  return runProcess('powershell.exe', powerShellArguments, { timeoutMs });
}

/**
 * The commands that create (or re-create) the rule and turn off inbound block
 * rules on this app's executable. Also shown to the user to run by hand.
 * @param {number} port
 * @param {string} programPath  the running executable (process.execPath)
 */
export function buildAddRuleCommand(port, programPath) {
  const ruleName = powerShellString(FIREWALL_RULE_NAME);
  const removeOldRule = `Remove-NetFirewallRule -DisplayName ${ruleName} -ErrorAction SilentlyContinue`;
  const addRule =
    `New-NetFirewallRule -DisplayName ${ruleName} -Direction Inbound -Action Allow ` +
    `-Protocol TCP -LocalPort ${port} -Profile Private`;
  const disableBlockRules =
    `Get-NetFirewallApplicationFilter -Program ${powerShellString(programPath)} -ErrorAction SilentlyContinue | ` +
    'Get-NetFirewallRule | ' +
    "Where-Object { $_.Direction -eq 'Inbound' } | " +
    "Where-Object { $_.Action -eq 'Block' } | " +
    'Disable-NetFirewallRule';
  return `${removeOldRule}; ${addRule}; ${disableBlockRules}`;
}

function buildCheckScript(programPath) {
  return `
    $ErrorActionPreference = 'Stop'
    $rules = @()
    foreach ($rule in @(Get-NetFirewallRule -DisplayName ${powerShellString(FIREWALL_RULE_NAME)} -ErrorAction SilentlyContinue)) {
      $portFilter = $rule | Get-NetFirewallPortFilter
      $rules += [pscustomobject]@{
        enabled   = $rule.Enabled.ToString()
        direction = $rule.Direction.ToString()
        action    = $rule.Action.ToString()
        profile   = $rule.Profile.ToString()
        protocol  = [string]$portFilter.Protocol
        localPort = (@($portFilter.LocalPort) -join ',')
      }
    }
    $blockingRules = @()
    foreach ($filter in @(Get-NetFirewallApplicationFilter -Program ${powerShellString(programPath)} -ErrorAction SilentlyContinue)) {
      $rule = $filter | Get-NetFirewallRule
      $blockingRules += [pscustomobject]@{
        name      = $rule.DisplayName
        enabled   = $rule.Enabled.ToString()
        direction = $rule.Direction.ToString()
        action    = $rule.Action.ToString()
        profile   = $rule.Profile.ToString()
      }
    }
    [pscustomobject]@{ rules = $rules; programRules = $blockingRules } | ConvertTo-Json -Compress -Depth 4
  `;
}

/** ConvertTo-Json turns a one-item array into a plain object; undo that. */
function asList(value) {
  if (value === undefined || value === null) {
    return [];
  }
  if (Array.isArray(value)) {
    return value;
  }
  return [value];
}

function profileCoversPrivate(profileText) {
  // Values look like "Private", "Domain, Private", "Any".
  return profileText.includes('Private') || profileText.includes('Any');
}

/**
 * Turns the raw check result into one state for the UI. Pure, for tests.
 * @param {{ rules: object[], programRules: object[] }} raw
 * @param {number} port
 * @returns {{ state: 'ok'|'missing'|'disabled'|'wrong-port'|'not-private'|'blocked', message: string }}
 */
export function interpretFirewallCheck(raw, port) {
  const programRules = asList(raw.programRules);
  const blockingRules = programRules.filter((rule) => {
    const isEnabled = rule.enabled === 'True';
    const isInbound = rule.direction === 'Inbound';
    const isBlock = rule.action === 'Block';
    return isEnabled && isInbound && isBlock && profileCoversPrivate(rule.profile);
  });
  if (blockingRules.length > 0) {
    const ruleNames = [...new Set(blockingRules.map((rule) => rule.name))].join(', ');
    return {
      state: 'blocked',
      message:
        `Windows Firewall has a rule that blocks this app on private networks (${ruleNames}). ` +
        'It was probably created when a Windows "Allow access?" prompt was cancelled. ' +
        'Click "Add firewall rule" to turn it off (one Windows permission prompt).',
    };
  }

  const rules = asList(raw.rules);
  if (rules.length === 0) {
    return { state: 'missing', message: 'The firewall rule for the phone is not added yet.' };
  }

  const enabledRules = rules.filter((rule) => rule.enabled === 'True');
  if (enabledRules.length === 0) {
    return { state: 'disabled', message: 'The firewall rule exists but is turned off.' };
  }

  const matchingPortRule = enabledRules.find((rule) => {
    const ports = rule.localPort.split(',').map((portText) => portText.trim());
    const isAllowInbound = rule.action === 'Allow' && rule.direction === 'Inbound';
    return isAllowInbound && ports.includes(String(port));
  });
  if (matchingPortRule === undefined) {
    return {
      state: 'wrong-port',
      message: `The firewall rule does not open port ${port} (the port was probably changed). Add the rule again.`,
    };
  }

  if (!profileCoversPrivate(matchingPortRule.profile)) {
    return {
      state: 'not-private',
      message: 'The firewall rule is not active on private networks. Add the rule again.',
    };
  }

  return { state: 'ok', message: `Port ${port} is open on private networks.` };
}

/**
 * Checks the rule (no administrator rights needed).
 * Resolves { ok: true, state, message } or { ok: false, error }.
 */
export async function checkFirewall({ port, programPath }) {
  let result;
  try {
    result = await runPowerShell(buildCheckScript(programPath), 30_000);
  } catch (error) {
    return { ok: false, error: `Could not check the firewall: ${error.message}` };
  }
  if (result.exitCode !== 0) {
    const details = result.stderr.trim();
    return { ok: false, error: `Could not check the firewall (PowerShell exit code ${result.exitCode}). ${details}` };
  }

  let raw;
  try {
    raw = JSON.parse(result.stdout);
  } catch {
    return { ok: false, error: `Could not read the firewall check result: ${result.stdout.slice(0, 200)}` };
  }
  const interpretation = interpretFirewallCheck(raw, port);
  return { ok: true, ...interpretation };
}

/**
 * Adds the rule and turns off block rules on the app, through an elevated
 * PowerShell (one UAC prompt).
 * Resolves { ok: true } or { ok: false, cancelled?, error }.
 */
export async function addFirewallRule({ port, programPath }) {
  // Runs elevated: create the rule, exit 0 on success, 1 on failure.
  const elevatedScript = `
    $ErrorActionPreference = 'Stop'
    try {
      ${buildAddRuleCommand(port, programPath)} | Out-Null
      exit 0
    } catch {
      exit 1
    }
  `;
  // Runs normally: starts the elevated script and waits for it.
  const launcherScript = `
    try {
      $process = Start-Process -FilePath 'powershell.exe' -Verb RunAs -WindowStyle Hidden -Wait -PassThru -ArgumentList @(
        '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
        '-EncodedCommand', '${encodePowerShellCommand(elevatedScript)}'
      )
      exit $process.ExitCode
    } catch {
      # Start-Process throws when the user answers No to the UAC prompt.
      exit ${USER_CANCELLED_EXIT_CODE}
    }
  `;

  let result;
  try {
    // Long timeout: the user may take a while to answer the UAC prompt.
    result = await runPowerShell(launcherScript, 180_000);
  } catch (error) {
    return { ok: false, error: `Could not add the firewall rule: ${error.message}` };
  }

  if (result.exitCode === USER_CANCELLED_EXIT_CODE) {
    return { ok: false, cancelled: true, error: 'The Windows permission prompt was cancelled, so no rule was added.' };
  }
  if (result.exitCode !== 0) {
    return {
      ok: false,
      error: `Windows did not add the firewall rule (exit code ${result.exitCode}). Try the command by hand in an administrator PowerShell.`,
    };
  }
  return { ok: true };
}
