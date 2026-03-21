import { exec } from 'node:child_process';

const url = process.argv[2] || 'http://localhost:4312';
const platform = process.platform;
const command = platform === 'darwin'
  ? `open ${JSON.stringify(url)}`
  : platform === 'win32'
    ? `start "" ${JSON.stringify(url)}`
    : `xdg-open ${JSON.stringify(url)}`;

exec(command, (error) => {
  if (error) {
    console.error(`Could not open browser automatically: ${error.message}`);
    process.exitCode = 1;
  }
});
