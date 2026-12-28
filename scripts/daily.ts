// Has Windows copy backups here by itself. It looks every hour, so a computer that was
// asleep or away from the network catches up, but copies only once a day.
import { join } from 'node:path';
import { must, Problem } from './shell.ts';

const TASK = 'Orbit backup';
/**
 * The task runs whatever is checked out. An older deploy.ts would take `backup scheduled` as
 * `backup` and make one on the server every hour, but refuses a word it doesn't know.
 */
export const DAILY = 'copy-if-due';

const REGISTER = `
$ErrorActionPreference = 'Stop'
$line = '--headless "{0}" "{1}" {2}' -f $env:ORBIT_NODE, $env:ORBIT_SCRIPT, $env:ORBIT_COMMAND
$action = New-ScheduledTaskAction -Execute "$env:SystemRoot\\System32\\conhost.exe" -Argument $line
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(5) -RepetitionInterval (New-TimeSpan -Hours 1)
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 15)
Register-ScheduledTask -TaskName $env:ORBIT_TASK -Description 'Copies the newest Orbit backup to this computer once a day. See docs/deploy.md.' -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
`;
const REMOVE = `
$ErrorActionPreference = 'Stop'
Get-ScheduledTask | Where-Object TaskName -eq $env:ORBIT_TASK | Unregister-ScheduledTask -Confirm:$false
`;

function powershell(script: string, env: Record<string, string>): void {
  if (process.platform !== 'win32') {
    throw new Problem(
      `This is only for Windows. Elsewhere, have cron run this every hour:\n  node scripts/deploy.ts ${DAILY}`,
    );
  }
  const program = join(
    process.env.SystemRoot ?? 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  );
  must([program, '-NoProfile', '-NonInteractive', '-Command', script], {
    env: { ...process.env, ...env },
  });
}

export const startDaily = (script: string, task = TASK) =>
  powershell(REGISTER, {
    ORBIT_TASK: task,
    ORBIT_SCRIPT: script,
    ORBIT_NODE: process.execPath,
    ORBIT_COMMAND: DAILY,
  });

export function stopDaily(task = TASK): void {
  if (process.platform === 'win32') powershell(REMOVE, { ORBIT_TASK: task });
  else console.log('Take it out of cron as well.');
}
