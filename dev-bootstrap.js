const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const net = require('net');

const DATA_DIR = path.join(__dirname, '.data');
const AZURITE_DIR = path.join(DATA_DIR, 'azurite');

async function waitForPort(port, host = '127.0.0.1', timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      await new Promise((resolve, reject) => {
        const sock = net.createConnection(port, host, () => { sock.end(); resolve(); });
        sock.on('error', reject);
      });
      return true;
    } catch {
      await new Promise(r => setTimeout(r, 300));
    }
  }
  throw new Error(`Port ${port} not ready after ${timeoutMs}ms`);
}

// Starts ONLY the local Azure Blob emulator (Azurite) for file storage.
// The application database is Azure SQL (see config/database.js) and is reached
// directly over the network — no local Mongo instance is started anymore.
async function startDevServices() {
  console.log('\n=== Starting local dev services ===\n');

  fs.mkdirSync(DATA_DIR, { recursive: true });

  // Azurite Blob Storage (local stand-in for Azure Blob)
  console.log('[1/2] Starting Azurite Blob Storage...');
  fs.mkdirSync(AZURITE_DIR, { recursive: true });
  const azuriteMain = path.join(__dirname, 'node_modules', 'azurite', 'dist', 'src', 'blob', 'main.js');
  const azurite = spawn(process.execPath, [azuriteMain, '--blobPort', '10000', '--location', AZURITE_DIR, '--silent', '--skipApiVersionCheck'], { stdio: 'pipe', windowsHide: true });
  azurite.stdout.on('data', d => process.stdout.write(`[azurite] ${d}`));
  azurite.stderr.on('data', d => process.stderr.write(`[azurite] ${d}`));
  azurite.on('error', err => console.error('Azurite error:', err));

  try {
    await waitForPort(10000);
    console.log('  ✅ Azurite ready on port 10000\n');
  } catch {
    console.error('  ❌ Azurite failed to start on port 10000');
    azurite.kill();
    process.exit(1);
  }

  process.env.AZURE_STORAGE_CONNECTION_STRING =
    'DefaultEndpointsProtocol=http;AccountName=devstoreaccount1;' +
    'AccountKey=Eby8vdM02xNOcqFlqUwJPLlmEtlCDXJ1OUzFT50uSRZ6IFsuFq2UVErCz4I6tq/K1SZFPTOtr/KBHBeksoGMGw==;' +
    'BlobEndpoint=http://127.0.0.1:10000/devstoreaccount1;';

  console.log('[2/2] Creating blob container...');
  const { BlobServiceClient } = require('@azure/storage-blob');
  const blobClient = BlobServiceClient.fromConnectionString(process.env.AZURE_STORAGE_CONNECTION_STRING);
  await blobClient.getContainerClient('skillmatrix').createIfNotExists();
  console.log('  ✅ Container "skillmatrix" ready\n');

  console.log('=== All services ready. Starting application (Azure SQL) ===\n');

  function cleanup() {
    console.log('\n=== Shutting down ===');
    azurite.kill();
    process.exit(0);
  }
  process.on('SIGINT', cleanup);
  process.on('SIGTERM', cleanup);
  process.on('exit', cleanup);

  require('./server');
}

startDevServices().catch(err => {
  console.error('Fatal:', err);
  process.exit(1);
});
