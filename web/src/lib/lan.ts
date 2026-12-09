const LAN = /^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)$/;

export const isLanHost = (host: string | null) => LAN.test((host ?? '').replace(/:\d+$/, ''));
