// Has Windows run `deploy backup scheduled` by itself. It looks every hour, so a computer that was
// asleep or away from the network catches up, but copies only once a day.
import { join } from 'node:path';
import { must, Problem } from './shell.ts';

const TASK = 'Orbit backup';

const REGISTER = `
$ErrorActionPreference = 'Stop'
$line = '--headless "{0}" "{1}" backup scheduled' -f $env:ORBIT_NODE, $env:ORBIT_SCRIPT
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
      'This is only for Windows. Elsewhere, have cron run this every hour:\n  node scripts/deploy.ts backup scheduled',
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
  powershell(REGISTER, { ORBIT_TASK: task, ORBIT_SCRIPT: script, ORBIT_NODE: process.execPath });

export const stopDaily = (task = TASK) => powershell(REMOVE, { ORBIT_TASK: task });
