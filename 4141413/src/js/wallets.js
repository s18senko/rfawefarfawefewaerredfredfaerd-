export const WALLET_PROFILES = {
  trust: {
    id: 'trust',
    label: 'Trust Wallet',
    description: 'Best support for TRON + WalletConnect deep-link',
    buildLinks: (uri) => {
      const encoded = encodeURIComponent(uri);
      return {
        universal: `https://link.trustwallet.com/wc?uri=${encoded}`,
        scheme: `trust://wc?uri=${encoded}`
      };
    }
  },
  okx: {
    id: 'okx',
    label: 'OKX Wallet',
    description: 'Connect via QR or OKX app deeplink',
    buildLinks: (uri) => {
      const encoded = encodeURIComponent(uri);
      return {
        universal: `https://www.okx.com/download?deeplink=${encodeURIComponent(`okx://wallet/wc?uri=${encoded}`)}`,
        scheme: `okx://wallet/wc?uri=${encoded}`
      };
    }
  },
  binance: {
    id: 'binance',
    label: 'Binance Web3',
    description: 'Connect in Binance app WalletConnect entrypoint',
    buildLinks: (uri) => {
      const encoded = encodeURIComponent(uri);
      return {
        universal: `https://www.binance.com/en/download`,
        scheme: `bnc://app.binance.com/wc?uri=${encoded}`
      };
    }
  },
  bybit: {
    id: 'bybit',
    label: 'Bybit Wallet',
    description: 'Connect Bybit Web3 wallet using QR/deeplink',
    buildLinks: (uri) => {
      const encoded = encodeURIComponent(uri);
      return {
        universal: 'https://www.bybit.com/en/web3',
        scheme: `bybitapp://wc?uri=${encoded}`
      };
    }
  }
};

export const WALLET_ORDER = ['trust', 'okx', 'binance', 'bybit'];

export function getWalletProfile(walletId) {
  return WALLET_PROFILES[walletId] || WALLET_PROFILES.trust;
}
