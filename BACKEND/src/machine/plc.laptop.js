// Portable factory launcher. Keep collector credentials separate from ERP settings.
const path = require('path');
const fs = require('fs');
const envFile = path.resolve(__dirname, '../../.env.collector');
if (!fs.existsSync(envFile)) {
  console.error('Create BACKEND/.env.collector using deploy/plc/laptop.env.example first.');
  process.exit(1);
}
process.env.PLC_ENV_FILE = envFile;
require('dotenv').config({ path: envFile, quiet: true, override: true });
require('./plc.collector').main().catch(error => {
  console.error('[PLC-COLLECTOR]', error.message);
  process.exitCode = 1;
});
