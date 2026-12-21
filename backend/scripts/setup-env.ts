import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

/** Creates .env from .env.example with fresh local secrets. Refuses to overwrite an existing .env. */
if (existsSync('.env')) {
  console.log('.env already exists, leaving it alone.');
  process.exit(0);
}

const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const oneLine = (pem: string) => pem.trim().replace(/\n/g, '\\n');

const values: Record<string, string> = {
  JWT_PRIVATE_KEY: oneLine(privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()),
  JWT_PUBLIC_KEY: oneLine(publicKey.export({ type: 'spki', format: 'pem' }).toString()),
  PHONE_HASH_PEPPER: randomBytes(32).toString('base64url'),
  OTP_HMAC_SECRET: randomBytes(32).toString('base64url'),
  PII_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
};

const out = readFileSync('.env.example', 'utf8').replace(
  /^(\w+)=__generated__$/gm,
  (_m, name: string) => `${name}="${values[name] ?? ''}"`,
);
writeFileSync('.env', out);
console.log('.env created with fresh local secrets.');
