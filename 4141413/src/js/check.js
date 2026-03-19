const WC_PROJECT_ID = 'd25e40ff116d1b959932c04dfe3b51c5';
const TRON_FULL_HOST = 'https://api.trongrid.io';
const WALLETCONNECT_INDEXED_DB_NAMES = ['WALLET_CONNECT_V2_INDEXED_DB', 'walletconnect', 'keyvaluestorage'];
const TRON_API_KEY = '';
const USDT_TRON = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t';
const CONNECT_TIMEOUT_MS = 45000;
const RETRYABLE_STATUS_CODES = new Set([429, 500, 502, 503, 504]);

const metadata = {
  name: 'AMLBot',
  description: 'Trust Wallet AML screening for TRON operations',
  url: window.location.origin,
  icons: [`data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="#09172f"/><path d="M32 10l17 10v12c0 11-7.7 18-17 22C22.7 50 15 43 15 32V20l17-10z" fill="#257cff"/><path d="M25 31l5 5 10-11" stroke="white" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>')}`]
};

const USDT_MIN_ABI = [
  {
    constant: true,
    inputs: [{ name: 'who', type: 'address' }],
    name: 'balanceOf',
    outputs: [{ name: '', type: 'uint256' }],
    stateMutability: 'view',
    type: 'function'
  }
];

const state = {
  connectedWallet: null,
  connectedAddress: '',
  connectedChainId: 'tron:0x2b6653dc'
};

let walletConnectAdapterModulePromise;

function debugLog(scope, message, details) {
  const timestamp = new Date().toISOString();
  if (typeof details === 'undefined') {
    console.log(`[AMLBot][${timestamp}][${scope}] ${message}`);
  } else {
    console.log(`[AMLBot][${timestamp}][${scope}] ${message}`, details);
  }
}

function shorten(value, left = 6, right = 6) {
  if (!value || value.length < left + right + 3) return value;
  return `${value.slice(0, left)}...${value.slice(-right)}`;
}

function formatDateTime(value) {
  return new Intl.DateTimeFormat('ru-RU', {
    dateStyle: 'medium',
    timeStyle: 'medium'
  }).format(value);
}

function formatAmount(value, suffix) {
  return `${Number(value).toLocaleString('en-US', { maximumFractionDigits: 2, minimumFractionDigits: 2 })} ${suffix}`;
}

function isRetryableHttpError(error) {
  const status = Number(error?.response?.status || error?.status || 0);
  return RETRYABLE_STATUS_CODES.has(status);
}

async function withRetry(task, attempts = 3, delayMs = 400, label = 'rpc_call') {
  let lastError;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      debugLog('withRetry', `Attempt ${attempt}/${attempts} started`, { label });
      const result = await task();
      debugLog('withRetry', `Attempt ${attempt}/${attempts} succeeded`, { label });
      return result;
    } catch (error) {
      lastError = error;
      const retryable = isRetryableHttpError(error);
      debugLog('withRetry', `Attempt ${attempt}/${attempts} failed`, {
        label,
        retryable,
        message: error?.message || String(error),
        status: Number(error?.response?.status || error?.status || 0)
      });
      if (!retryable || attempt === attempts) break;
      await new Promise((resolve) => setTimeout(resolve, delayMs * attempt));
    }
  }

  throw lastError;
}

async function ensureBufferPolyfill() {
  debugLog('ensureBufferPolyfill', 'Checking Buffer/process polyfills');

  if (typeof globalThis.Buffer === 'undefined') {
    const { Buffer } = await import('https://esm.sh/buffer@6.0.3');
    globalThis.Buffer = Buffer;
  }

  if (typeof globalThis.process === 'undefined') {
    globalThis.process = { env: {} };
  }
}

async function ensureTronWalletConnectAdapter() {
  if (!walletConnectAdapterModulePromise) {
    debugLog('ensureTronWalletConnectAdapter', 'Loading official TRON WalletConnect adapter');
    walletConnectAdapterModulePromise = import('https://esm.sh/@tronweb3/walletconnect-tron@4.0.2');
  }

  return walletConnectAdapterModulePromise;
}

function createTronWeb(address) {
  debugLog('createTronWeb', 'Creating TronWeb client', {
    host: TRON_FULL_HOST,
    hasApiKey: Boolean(TRON_API_KEY),
    address: address ? shorten(address) : null
  });

  const headers = TRON_API_KEY ? { 'TRON-PRO-API-KEY': TRON_API_KEY } : undefined;
  const tronWeb = new window.TronWeb({ fullHost: TRON_FULL_HOST, headers });

  if (address) {
    tronWeb.setAddress(address);
  }

  return tronWeb;
}

function validateTronAddress(value) {
  return /^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(value || '');
}

function getOpenInTrustWalletUrl() {
  return `https://link.trustwallet.com/open_url?coin_id=195&url=${encodeURIComponent(window.location.href)}`;
}

async function connectTrustWalletTron() {
  debugLog('connectTrustWalletTron', 'Starting Trust Wallet adapter flow');
  await ensureBufferPolyfill();

  const { WalletConnectWallet, WalletConnectChainID } = await ensureTronWalletConnectAdapter();
  const wallet = new WalletConnectWallet({
    network: WalletConnectChainID.Mainnet,
    options: {
      projectId: WC_PROJECT_ID,
      relayUrl: 'wss://relay.walletconnect.com',
      metadata
    },
    themeMode: 'dark'
  });

  const connectResult = await Promise.race([
    wallet.connect({
      onUri: (uri) => {
        debugLog('connectTrustWalletTron', 'WalletConnect URI generated', {
          uriPreview: `${String(uri).slice(0, 24)}...`
        });
      }
    }),
    new Promise((_, reject) => {
      setTimeout(() => reject(new Error('Истёк таймаут подключения к Trust Wallet (45 сек)')), CONNECT_TIMEOUT_MS);
    })
  ]);

  const address = connectResult?.address || connectResult?.accounts?.[0] || '';

async function clearWalletConnectIndexedDb() {
  if (!('indexedDB' in window)) {
    debugLog('clearWalletConnectIndexedDb', 'indexedDB is not available in this browser');
    return;
  }

  debugLog('clearWalletConnectIndexedDb', 'Removing WalletConnect indexedDB databases');

  await Promise.all(WALLETCONNECT_INDEXED_DB_NAMES.map((databaseName) => new Promise((resolve) => {
    try {
      const request = window.indexedDB.deleteDatabase(databaseName);
      request.onsuccess = () => {
        debugLog('clearWalletConnectIndexedDb', 'Deleted indexedDB database', { databaseName });
        resolve();
      };
      request.onerror = () => {
        debugLog('clearWalletConnectIndexedDb', 'Failed to delete indexedDB database', {
          databaseName,
          message: request.error?.message || 'unknown_error'
        });
        resolve();
      };
      request.onblocked = () => {
        debugLog('clearWalletConnectIndexedDb', 'indexedDB delete blocked', { databaseName });
        resolve();
      };
    } catch (error) {
      debugLog('clearWalletConnectIndexedDb', 'Exception while deleting indexedDB database', {
        databaseName,
        message: error?.message || String(error)
      });
      resolve();
    }
  })));
}

  await clearWalletConnectIndexedDb();
  if (!validateTronAddress(address)) {
    throw new Error('Не удалось получить корректный TRON-адрес из Trust Wallet');
  }

  state.connectedWallet = wallet;
  state.connectedAddress = address;

  debugLog('connectTrustWalletTron', 'Trust Wallet connected successfully', {
    address: shorten(address),
    chainId: state.connectedChainId
  });

  return { wallet, address, chainId: state.connectedChainId };
}

async function fetchWalletSnapshot(address) {
  debugLog('fetchWalletSnapshot', 'Loading public-chain wallet snapshot', { address: shorten(address) });

  const tronWeb = createTronWeb(address);
  const usdtContract = await tronWeb.contract(USDT_MIN_ABI, USDT_TRON);

  const [account, accountResources, bandwidth, trxSun, usdtRaw] = await Promise.all([
    withRetry(() => tronWeb.trx.getAccount(address), 3, 400, 'trx_getAccount'),
    withRetry(() => tronWeb.trx.getAccountResources(address), 3, 400, 'trx_getAccountResources'),
    withRetry(() => tronWeb.trx.getBandwidth(address), 3, 400, 'trx_getBandwidth'),
    withRetry(() => tronWeb.trx.getBalance(address), 3, 400, 'trx_getBalance'),
    withRetry(() => usdtContract.balanceOf(address).call({ from: address }), 3, 400, 'usdt_balanceOf')
  ]);

  const trx = Number(tronWeb.fromSun(trxSun));
  const usdt = Number(usdtRaw) / 1_000_000;
  const energyLimit = Number(accountResources?.EnergyLimit || 0);
  const energyUsed = Number(accountResources?.EnergyUsed || 0);
  const freeEnergy = Math.max(0, energyLimit - energyUsed);
  const createTime = account?.create_time ? new Date(Number(account.create_time)) : null;
  const isActivated = Boolean(account?.address);

  const snapshot = {
    address,
    trx,
    usdt,
    bandwidth: Number(bandwidth || 0),
    freeEnergy,
    energyLimit,
    activationDate: createTime,
    isActivated,
    hasApiKey: Boolean(TRON_API_KEY)
  };

  debugLog('fetchWalletSnapshot', 'Snapshot ready', {
    address: shorten(address),
    trx,
    usdt,
    bandwidth: snapshot.bandwidth,
    freeEnergy,
    isActivated
  });

  return snapshot;
}

function buildAssessment(snapshot) {
  debugLog('buildAssessment', 'Building analyst-oriented screening summary', {
    address: shorten(snapshot.address)
  });

  const flags = [];
  let risk = 'low';

  if (!snapshot.isActivated) {
    flags.push('Address is not activated on TRON mainnet.');
    risk = 'high';
  }

  if (snapshot.usdt > 0 && snapshot.trx < 5) {
    flags.push('USDT is present while TRX balance is low; operational transfers may fail without more TRX.');
    if (risk === 'low') risk = 'medium';
  }

  if (snapshot.bandwidth < 300) {
    flags.push('Low bandwidth detected; expect additional network friction for outgoing activity.');
    if (risk === 'low') risk = 'medium';
  }

  if (snapshot.activationDate && (Date.now() - snapshot.activationDate.getTime()) < 1000 * 60 * 60 * 24 * 7) {
    flags.push('Recently activated wallet; route for analyst review before approving high-value flows.');
    if (risk === 'low') risk = 'medium';
  }

  if (flags.length === 0) {
    flags.push('No immediate operational anomalies were found in the public TRON snapshot.');
  }

  const resourceItems = [
    `TRX available: ${formatAmount(snapshot.trx, 'TRX')}.`,
    `USDT available: ${formatAmount(snapshot.usdt, 'USDT')}.`,
    `Bandwidth available: ${snapshot.bandwidth.toLocaleString('en-US')}.`,
    `Free energy available: ${snapshot.freeEnergy.toLocaleString('en-US')}.`,
    snapshot.activationDate
      ? `Activation date: ${formatDateTime(snapshot.activationDate)}.`
      : 'Activation date is unavailable from the public node response.'
  ];

  const analystNote = risk === 'low'
    ? 'Public-chain posture looks operationally healthy. The next step is backend AML enrichment for exposure and sanctions checks.'
    : risk === 'medium'
      ? 'Public-chain signals suggest manual review before approving sensitive wallet activity. Continue with backend AML enrichment.'
      : 'Public-chain posture shows elevated operational risk. Escalate the case and do not rely on front-end signals alone.';

  return {
    risk,
    flags,
    resourceItems,
    analystNote
  };
}

function renderAssessment(snapshot, assessment) {
  debugLog('renderAssessment', 'Rendering screening report', {
    address: shorten(snapshot.address),
    risk: assessment.risk
  });

  const result = document.getElementById('result');
  const riskBadge = document.getElementById('riskBadge');
  const riskTitles = {
    low: 'Low review pressure',
    medium: 'Medium review pressure',
    high: 'High review pressure'
  };

  document.getElementById('resultTitle').textContent = riskTitles[assessment.risk];
  document.getElementById('resultAddress').textContent = snapshot.address;
  document.getElementById('trxBal').textContent = formatAmount(snapshot.trx, 'TRX');
  document.getElementById('usdtBal').textContent = formatAmount(snapshot.usdt, 'USDT');
  document.getElementById('activationStatus').textContent = snapshot.isActivated
    ? (snapshot.activationDate ? formatDateTime(snapshot.activationDate) : 'Activated')
    : 'Not activated';
  document.getElementById('analystNote').textContent = assessment.analystNote;
  document.getElementById('checkedAt').textContent = formatDateTime(new Date());

  riskBadge.textContent = riskTitles[assessment.risk];
  riskBadge.className = `risk-pill ${assessment.risk}`;

  const resourceList = document.getElementById('resourceList');
  const flagsList = document.getElementById('flagsList');
  resourceList.innerHTML = assessment.resourceItems.map((item) => `<li>${item}</li>`).join('');
  flagsList.innerHTML = assessment.flags.map((item) => `<li>${item}</li>`).join('');

  result.classList.remove('hidden');
  result.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function setSessionState() {
  const sessionStatus = document.getElementById('sessionStatus');
  const sessionHint = document.getElementById('sessionHint');
  const useConnectedBtn = document.getElementById('useConnectedBtn');

  if (state.connectedAddress) {
    sessionStatus.textContent = `Connected: ${shorten(state.connectedAddress)}`;
    sessionHint.textContent = 'Ready to use the connected Trust Wallet address for screening.';
    useConnectedBtn.disabled = false;
  } else {
    sessionStatus.textContent = 'No wallet connected';
    sessionHint.textContent = 'Use WalletConnect-compatible Trust Wallet flow for mobile screening.';
    useConnectedBtn.disabled = true;
  }
}

async function runScreening(address) {
  if (!validateTronAddress(address)) {
    throw new Error('Введите корректный TRON-адрес в формате Base58.');
  }

  const snapshot = await fetchWalletSnapshot(address);
  const assessment = buildAssessment(snapshot);
  renderAssessment(snapshot, assessment);
}

function attachTrustWalletLink() {
  const link = document.getElementById('openInTrustWallet');
  if (!link) return;
  link.href = getOpenInTrustWalletUrl();
}

document.addEventListener('DOMContentLoaded', () => {
  debugLog('DOMContentLoaded', 'Initializing screening page');

  const connectWalletBtn = document.getElementById('connectWalletBtn');
  const useConnectedBtn = document.getElementById('useConnectedBtn');
  const screeningForm = document.getElementById('screeningForm');
  const addressInput = document.getElementById('addressInput');

  attachTrustWalletLink();
  setSessionState();

  connectWalletBtn?.addEventListener('click', async () => {
    connectWalletBtn.disabled = true;
    connectWalletBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i><span>Connecting Trust Wallet...</span>';

    try {
      const { address } = await connectTrustWalletTron();
      addressInput.value = address;
      setSessionState();
    } catch (error) {
      const message = error?.message || String(error);
      debugLog('connectWalletBtn', 'Wallet connection failed', { message });
      alert(`Ошибка подключения: ${message}`);
    } finally {
      connectWalletBtn.disabled = false;
      connectWalletBtn.innerHTML = '<i class="fa-solid fa-wallet"></i><span>Connect Trust Wallet</span>';
    }
  });

  useConnectedBtn?.addEventListener('click', async () => {
    if (!state.connectedAddress) return;
    addressInput.value = state.connectedAddress;
    try {
      await runScreening(state.connectedAddress);
    } catch (error) {
      const message = error?.message || String(error);
      debugLog('useConnectedBtn', 'Connected-address screening failed', { message });
      alert(`Ошибка проверки: ${message}`);
    }
  });

  screeningForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const targetAddress = addressInput.value.trim();

    try {
      await runScreening(targetAddress);
    } catch (error) {
      const message = error?.message || String(error);
      debugLog('screeningForm', 'Manual screening failed', { message });
      alert(`Ошибка проверки: ${message}`);
    }
  });
});
  resetWalletConnectState('page_bootstrap').catch((error) => {
    debugLog('DOMContentLoaded', 'Initial WalletConnect cleanup failed', {
      message: error?.message || String(error)
    });
  });
