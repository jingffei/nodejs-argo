#!/usr/bin/env node

const http = require("http");
const axios = require("axios");
const os = require('os');
const fs = require("fs");
const path = require("path");
const crypto = require('crypto');
const { promisify } = require('util');
const { exec: execCommand, execSync } = require('child_process');
const exec = promisify(execCommand);
const UPLOAD_URL = process.env.UPLOAD_URL || '';      // 节点或订阅自动上传地址,需填写部署Merge-sub项目后的首页地址,例如：https://merge.xxx.com
const PROJECT_URL = process.env.PROJECT_URL || '';    // 需要上传订阅或保活时需填写项目分配的url,例如：https://google.com
const AUTO_ACCESS = process.env.AUTO_ACCESS || false; // false关闭自动保活，true开启,需同时填写PROJECT_URL变量
const FILE_PATH = process.env.FILE_PATH || '.npm';    // 运行目录,sub节点文件保存目录
const SUB_PATH = process.env.SUB_PATH || 'igacsub';       // 订阅路径
const PORT = process.env.SERVER_PORT || process.env.PORT || 25887;        // http服务订阅端口
const UUID = process.env.UUID || '6fce81fa-60e9-4363-8fc0-f4a117ec5049'; // 使用哪吒v1,在不同的平台运行需修改UUID,否则会覆盖
const NEZHA_SERVER = process.env.NEZHA_SERVER || '';        // 哪吒v1填写形式: nz.abc.com:8008  哪吒v0填写形式：nz.abc.com
const NEZHA_PORT = process.env.NEZHA_PORT || '';            // 使用哪吒v1请留空，哪吒v0需填写
const NEZHA_KEY = process.env.NEZHA_KEY || '';              // 哪吒v1的NZ_CLIENT_SECRET或哪吒v0的agent密钥
const ARGO_DOMAIN = process.env.ARGO_DOMAIN || 'altaretunnel.xiaodeng.eu.cc';          // 固定隧道域名,留空即启用临时隧道
const ARGO_AUTH = process.env.ARGO_AUTH || 'eyJhIjoiMzc4ZTZiNDUzMmJkMjdmZjgxOTNlNWJjZmFlNmJlMjUiLCJ0IjoiNTBjNWRmY2EtYzVlOC00YmIzLWFlMTEtOWFmY2IxYTZlMDU0IiwicyI6Ik9EVm1NVEV6T0RndFpEbGpOQzAwT1RoaExUbGlNR1V0T0RkbU1qbGhNekV6TUdRMCJ9';              // 固定隧道密钥json或token,留空即启用临时隧道,json获取地址：https://json.zone.id
const ARGO_PORT = process.env.ARGO_PORT || 8001;            // 固定隧道端口,使用token需在cloudflare后台设置和这里一致
const S5_PORT = process.env.S5_PORT || '';                  // socks5端口，支持多端口的可以填写，否则留空
const HY2_PORT = process.env.HY2_PORT || '';                // hy2端口，支持多端口的可以填写，否则留空
const REALITY_PORT = process.env.REALITY_PORT || '';        // reality端口，支持多端口的可以填写，否则留空
const CFIP = process.env.CFIP || 'saas.sin.fan';            // 节点优选域名或优选ip
const CFPORT = process.env.CFPORT || 443;                   // 节点优选域名或优选ip对应的端口
const NAME = process.env.NAME || 'Altare';                        // 节点名称
const CHAT_ID = process.env.CHAT_ID || '';                  // Telegram chat_id  两个变量不全不推送节点到TG 
const BOT_TOKEN = process.env.BOT_TOKEN || '';              // Telegram bot_token 两个变量不全不推送节点到TG 
const SHOW_LOG = !['false', 'disable', 'no'].includes((process.env.SHOW_LOG || 'true').toLowerCase()); // 是否显示日志输出，true/yes显示，false/disable/no屏蔽，默认显示

// 控制日志输出

// ── Logging ────────────────────────────────────────────────────────────────
if (!SHOW_LOG) {
  console.log = () => {};
  console.error = () => {};
}
function alwaysLog(msg) {
  process.stdout.write(msg + "\n");
}
// ── Filesystem setup ───────────────────────────────────────────────────────
if (!fs.existsSync(FILE_PATH)) {
  fs.mkdirSync(FILE_PATH, { recursive: true });
}
function isValidPort(port) {
  if (port === null || port === undefined || port === "") return false;
  if (typeof port === "string" && port.trim() === "") return false;
  const portNum = parseInt(port, 10);
  return Number.isInteger(portNum) && portNum >= 1 && portNum <= 65535;
}
function generateRandomName() {
  const characters = "abcdefghijklmnopqrstuvwxyz";
  let result = "";
  for (let i = 0; i < 6; i++) {
    result += characters.charAt(Math.floor(Math.random() * characters.length));
  }
  return result;
}
// ── Runtime paths ──────────────────────────────────────────────────────────
let subContent = null;
let privateKey = "";
let publicKey = "";
const npmName = generateRandomName();
const webName = generateRandomName();
const botName = generateRandomName();
const phpName = generateRandomName();
let npmPath = path.join(FILE_PATH, npmName);      // Nezha agent (port mode)
let phpPath = path.join(FILE_PATH, phpName);      // Nezha agent (legacy mode)
let webPath = path.join(FILE_PATH, webName);      // xray-core binary
let botPath = path.join(FILE_PATH, botName);      // cloudflared binary
let subPath = path.join(FILE_PATH, "sub.txt");
let listPath = path.join(FILE_PATH, "list.txt");
let bootLogPath = path.join(FILE_PATH, "boot.log");
let configPath = path.join(FILE_PATH, "config.json");
let certPath = path.resolve(FILE_PATH, "cert.pem");
let keyPath = path.resolve(FILE_PATH, "private.key");
// ── Helpers ────────────────────────────────────────────────────────────────
function deleteNodes() {
  try {
    if (!UPLOAD_URL) return;
    if (!fs.existsSync(subPath)) return;
    const fileContent = fs.readFileSync(subPath, "utf8");
    const decoded = Buffer.from(fileContent, "base64").toString("utf8");
    const nodes = decoded.split("\n").filter((line) =>
      /(vless|vmess|trojan|hysteria2|socks):\/\//.test(line)
    );
    if (nodes.length === 0) return;
    axios
      .post(
        `${UPLOAD_URL}/api/delete-nodes`,
        JSON.stringify({ nodes }),
        { headers: { "Content-Type": "application/json" } }
      )
      .catch(() => null);
  } catch {
    // ignore
  }
}
function cleanupOldFiles() {
  try {
    const files = fs.readdirSync(FILE_PATH);
    for (const file of files) {
      const filePath = path.join(FILE_PATH, file);
      try {
        const stat = fs.statSync(filePath);
        if (stat.isFile()) fs.unlinkSync(filePath);
      } catch {
        // ignore
      }
    }
  } catch {
    // ignore
  }
}
// X25519 keypair for Reality
function generateX25519Keypair() {
  const { publicKey: pubKey, privateKey: privKey } = crypto.generateKeyPairSync("x25519");
  return {
    privateKey: privKey.export({ type: "pkcs8", format: "der" }).subarray(-32).toString("base64url"),
    publicKey: pubKey.export({ type: "spki", format: "der" }).subarray(-32).toString("base64url"),
  };
}
function generateOrLoadKeyPair() {
  const keyFilePath = path.join(FILE_PATH, "key.txt");
  if (fs.existsSync(keyFilePath)) {
    try {
      const content = fs.readFileSync(keyFilePath, "utf8");
      const privateKeyMatch = content.match(/PrivateKey:\s*(.*)/);
      const publicKeyMatch = content.match(/PublicKey:\s*(.*)/);
      if (privateKeyMatch && publicKeyMatch) {
        privateKey = privateKeyMatch[1].trim();
        publicKey = publicKeyMatch[1].trim();
        console.log("Private Key:", privateKey);
        console.log("Public Key:", publicKey);
        return;
      }
    } catch {
      // fall through to regenerate
    }
  }
  const keypair = generateX25519Keypair();
  privateKey = keypair.privateKey;
  publicKey = keypair.publicKey;
  fs.writeFileSync(keyFilePath, `PrivateKey: ${privateKey}\nPublicKey: ${publicKey}\n`, "utf8");
  console.log("Private Key:", privateKey);
  console.log("Public Key:", publicKey);
}
// TLS certificates for Hysteria2
const FALLBACK_EC_KEY =
  "-----BEGIN EC PARAMETERS-----\n" +
  "BggqhkjOPQMBBw==\n" +
  "-----END EC PARAMETERS-----\n" +
  "-----BEGIN EC PRIVATE KEY-----\n" +
  "MHcCAQEEIM4792SEtPqIt1ywqTd/0bYidBqpYV/++siNnfBYsdUYoAoGCCqGSM49\n" +
  "AwEHoUQDQgAE1kHafPj07rJG+HboH2ekAI4r+e6TL38GWASANnngZreoQDF16ARa\n" +
  "/TsyLyFoPkhLxSbehH/NBEjHtSZGaDhMqQ==\n" +
  "-----END EC PRIVATE KEY-----\n";
const FALLBACK_CERT =
  "-----BEGIN CERTIFICATE-----\n" +
  "MIIBejCCASGgAwIBAgIUfWeQL3556PNJLp/veCFxGNj9crkwCgYIKoZIzj0EAwIw\n" +
  "EzERMA8GA1UEAwwIYmluZy5jb20wHhcNMjUwOTE4MTgyMDIyWhcNMzUwOTE2MTgy\n" +
  "MDIyWjATMREwDwYDVQQDDAhiaW5nLmNvbTBZMBMGByqGSM49AgEGCCqGSM49AwEH\n" +
  "A0IABNZB2nz49O6yRvh26B9npACOK/nuky9/BlgEgDZ54Ga3qEAxdegEWv07Mi8h\n" +
  "aD5IS8Um3oR/zQRIx7UmRmg4TKmjUzBRMB0GA1UdDgQWBBTV1cFID7UISE7PLTBR\n" +
  "BfGbgkrMNzAfBgNVHSMEGDAWgBTV1cFID7UISE7PLTBRBfGbgkrMNzAPBgNVHRMB\n" +
  "Af8EBTADAQH/MAoGCCqGSM49BAMCA0cAMEQCIAIDAJvg0vd/ytrQVvEcSm6XTlB+\n" +
  "eQ6OFb9LbLYL9f+sAiAffoMbi4y/0YUSlTtz7as9S8/lciBF5VCUoVIKS+vX2g==\n" +
  "-----END CERTIFICATE-----\n";
function ensureTlsCertificates(certPath, keyPath) {
  if (fs.existsSync(certPath) && fs.existsSync(keyPath)) return;
  fs.mkdirSync(path.dirname(certPath), { recursive: true });
  try {
    execSync("openssl version", { stdio: "ignore" });
    execSync(`openssl ecparam -genkey -name prime256v1 -out "${keyPath}"`, { stdio: "ignore" });
    execSync(
      `openssl req -new -x509 -days 3650 -key "${keyPath}" -out "${certPath}" -subj "/CN=bing.com"`,
      { stdio: "ignore" }
    );
    return;
  } catch {
    /* openssl not available, use fallbacks */
  }
  fs.writeFileSync(keyPath, FALLBACK_EC_KEY);
  fs.writeFileSync(certPath, FALLBACK_CERT);
}
function getCertificateFingerprint(certPath) {
  // Try openssl first
  try {
    const result = execSync(`openssl x509 -noout -fingerprint -sha256 -in "${certPath}"`, {
      encoding: "utf8",
      timeout: 3000,
    }).trim();
    const match = result.match(/=(.+)$/);
    if (match && match[1]) return match[1].toUpperCase();
  } catch {
    /* fall through to Node.js crypto */
  }
  // Fallback: Node.js crypto
  try {
    const certData = fs.readFileSync(certPath, "utf8");
    const derMatch = certData.match(/-----BEGIN CERTIFICATE-----([\s\S]+?)-----END CERTIFICATE-----/);
    if (!derMatch) return "";
    const derBase64 = derMatch[1].replace(/\s/g, "");
    const derBuffer = Buffer.from(derBase64, "base64");
    const hash = crypto.createHash("sha256").update(derBuffer).digest("hex");
    return hash.match(/.{2}/g).join(":").toUpperCase();
  } catch (error) {
    console.error("Failed to calculate certificate fingerprint:", error.message);
    return "";
  }
}
// ── xray config generation ─────────────────────────────────────────────────
function generateConfig() {
  const config = {
    log: { access: "/dev/null", error: "/dev/null", loglevel: "none" },
    inbounds: [
      {
        tag: "vless-fallback-in",
        port: ARGO_PORT,
        listen: "::",
        protocol: "vless",
        settings: {
          clients: [{ id: UUID, flow: "xtls-rprx-vision" }],
          decryption: "none",
          fallbacks: [
            { dest: 3001 },
            { path: "/vless-argo", dest: 3002 },
            { path: "/vmess-argo", dest: 3003 },
            { path: "/trojan-argo", dest: 3004 },
          ],
        },
        streamSettings: { network: "tcp" },
      },
      {
        tag: "vless-tcp-in",
        port: 3001,
        listen: "127.0.0.1",
        protocol: "vless",
        settings: { clients: [{ id: UUID }], decryption: "none" },
        streamSettings: { network: "tcp", security: "none" },
      },
      {
        tag: "vless-ws-in",
        port: 3002,
        listen: "127.0.0.1",
        protocol: "vless",
        settings: { clients: [{ id: UUID, level: 0 }], decryption: "none" },
        streamSettings: {
          network: "ws",
          security: "none",
          wsSettings: { path: "/vless-argo" },
        },
        sniffing: { enabled: true, destOverride: ["http", "tls", "quic"], metadataOnly: false },
      },
      {
        tag: "vmess-ws-in",
        port: 3003,
        listen: "127.0.0.1",
        protocol: "vmess",
        settings: { clients: [{ id: UUID, alterId: 0 }] },
        streamSettings: {
          network: "ws",
          wsSettings: { path: "/vmess-argo" },
        },
        sniffing: { enabled: true, destOverride: ["http", "tls", "quic"], metadataOnly: false },
      },
      {
        tag: "trojan-ws-in",
        port: 3004,
        listen: "127.0.0.1",
        protocol: "trojan",
        settings: { clients: [{ password: UUID }] },
        streamSettings: {
          network: "ws",
          wsSettings: { path: "/trojan-argo" },
        },
        sniffing: { enabled: true, destOverride: ["http", "tls", "quic"], metadataOnly: false },
      },
    ],
    dns: { servers: ["https+local://8.8.8.8/dns-query"] },
    outbounds: [{ protocol: "freedom", tag: "direct" }, { protocol: "blackhole", tag: "block" }],
  };
  // VLESS Reality inbound
  if (isValidPort(REALITY_PORT)) {
    config.inbounds.push({
      tag: "vless-in",
      listen: "::",
      port: parseInt(REALITY_PORT, 10),
      protocol: "vless",
      settings: {
        clients: [{ id: UUID, flow: "xtls-rprx-vision" }],
        decryption: "none",
      },
      streamSettings: {
        network: "raw",
        security: "reality",
        realitySettings: {
          show: false,
          dest: "www.iij.ad.jp:443",
          xver: 0,
          serverNames: ["www.iij.ad.jp"],
          privateKey,
          shortIds: [""],
        },
      },
    });
  }
  // Hysteria2 inbound
  if (isValidPort(HY2_PORT)) {
    config.inbounds.push({
      tag: "hysteria-in",
      listen: "::",
      port: parseInt(HY2_PORT, 10),
      protocol: "hysteria",
      settings: {
        version: 2,
        clients: [{ auth: UUID }],
      },
      streamSettings: {
        network: "hysteria",
        hysteriaSettings: {
          version: 2,
          masquerade: { type: "proxy", url: "https://bing.com" },
        },
        security: "tls",
        tlsSettings: {
          alpn: ["h3"],
          certificates: [{ certificateFile: certPath, keyFile: keyPath }],
        },
      },
    });
  }
  // SOCKS5 inbound
  if (isValidPort(S5_PORT)) {
    config.inbounds.push({
      tag: "s5-in",
      listen: "::",
      port: parseInt(S5_PORT, 10),
      protocol: "socks",
      settings: {
        auth: "password",
        accounts: [
          { user: UUID.substring(0, 8), pass: UUID.slice(-12) },
        ],
        udp: true,
      },
    });
  }
  fs.writeFileSync(configPath, JSON.stringify(config, null, 2));
}
// ── System architecture ────────────────────────────────────────────────────
function getSystemArchitecture() {
  const arch = os.arch();
  return arch === "arm" || arch === "arm64" || arch === "aarch64" ? "arm" : "amd";
}
// ── Download helpers ───────────────────────────────────────────────────────
function downloadFile(fileName, fileUrl, callback) {
  const tempFilePath = `${fileName}.download`;
  if (!fs.existsSync(FILE_PATH)) {
    fs.mkdirSync(FILE_PATH, { recursive: true });
  }
  const writer = fs.createWriteStream(tempFilePath);
  axios({
    method: "get",
    url: fileUrl,
    responseType: "stream",
  })
    .then((response) => {
      response.data.pipe(writer);
      writer.on("finish", () => {
        writer.close((closeError) => {
          if (closeError) {
            const msg = `Download ${path.basename(fileName)} failed: ${closeError.message}`;
            fs.unlink(tempFilePath, () => {});
            console.error(msg);
            callback(msg);
            return;
          }
          try {
            fs.renameSync(tempFilePath, fileName);
          } catch (renameError) {
            const msg = `Download ${path.basename(fileName)} failed: ${renameError.message}`;
            fs.unlink(tempFilePath, () => {});
            console.error(msg);
            callback(msg);
            return;
          }
          console.log(`Download ${path.basename(fileName)} successfully`);
          callback(null, fileName);
        });
      });
      writer.on("error", (err) => {
        fs.unlink(tempFilePath, () => {});
        const msg = `Download ${path.basename(fileName)} failed: ${err.message}`;
        console.error(msg);
        callback(msg);
      });
    })
    .catch((err) => {
      fs.unlink(tempFilePath, () => {});
      const msg = `Download ${path.basename(fileName)} failed: ${err.message}`;
      console.error(msg);
      callback(msg);
    });
}
function downloadWithRetry(fileInfo, callback) {
  const tryDownload = (urlIndex) => {
    downloadFile(fileInfo.fileName, fileInfo.fileUrls[urlIndex], (err, filePath) => {
      if (!err) {
        callback(null, filePath);
        return;
      }
      if (urlIndex + 1 < fileInfo.fileUrls.length) {
        console.log(`Retrying ${path.basename(fileInfo.fileName)} from backup source`);
        tryDownload(urlIndex + 1);
        return;
      }
      callback(err);
    });
  };
  tryDownload(0);
}
function authorizeFiles(filePaths) {
  const newPermissions = 0o775;
  for (const filePath of filePaths) {
    if (fs.existsSync(filePath)) {
      try {
        fs.chmodSync(filePath, newPermissions);
        console.log(`Empowerment success for ${filePath}: ${newPermissions.toString(8)}`);
      } catch (err) {
        console.error(`Empowerment failed for ${filePath}: ${err.message}`);
      }
    }
  }
}
// ── cloudflared from official GitHub releases ──────────────────────────────
async function downloadCloudflared() {
  const architecture = getSystemArchitecture();
  const assetName = architecture === "arm"
    ? "cloudflared-linux-arm64"
    : "cloudflared-linux-amd64";
  try {
    const response = await axios.get(
      "https://api.github.com/repos/cloudflare/cloudflared/releases/latest",
      { timeout: 15000, headers: { "User-Agent": "node.js" } }
    );
    const asset = response.data.assets.find((a) => a.name === assetName);
    if (!asset) {
      throw new Error(`Asset "${assetName}" not found in latest cloudflared release`);
    }
    await new Promise((resolve, reject) => {
      downloadFile(botPath, asset.browser_download_url, (err, filePath) => {
        if (err) reject(new Error(err));
        else resolve(filePath);
      });
    });
    fs.chmodSync(botPath, 0o755);
    console.log(`cloudflared (${assetName}) downloaded from official GitHub release`);
    return botPath;
  } catch (error) {
    console.error(`Failed to download cloudflared from GitHub: ${error.message}`);
    throw error;
  }
}
// ── Mirror-based file list (xray + Nezha agent) ────────────────────────────
function getMirrorFiles(architecture) {
  const baseUrl = architecture === "arm" ? "https://arm64.oooen.com" : "https://amd64.oooen.com";
  const backupUrl = architecture === "arm" ? "https://arm64.ssss.nyc.mn" : "https://amd64.ssss.nyc.mn";
  const files = [
    { fileName: webPath, fileUrls: [`${baseUrl}/web`, `${backupUrl}/web`] },
  ];
  if (NEZHA_SERVER && NEZHA_KEY) {
    if (NEZHA_PORT) {
      files.unshift({
        fileName: npmPath,
        fileUrls: [`${baseUrl}/agent`, `${backupUrl}/agent`],
      });
    } else {
      files.unshift({
        fileName: phpPath,
        fileUrls: [`${baseUrl}/v1`, `${backupUrl}/v1`],
      });
    }
  }
  return files;
}
// ── Run downloaded binaries ────────────────────────────────────────────────
async function startNezha() {
  if (!NEZHA_SERVER || !NEZHA_KEY) {
    console.log("NEZHA variable is empty, skip running");
    return;
  }
  const tlsPorts = new Set(["443", "8443", "2096", "2087", "2083", "2053"]);
  if (!NEZHA_PORT) {
    const port = NEZHA_SERVER.includes(":") ? NEZHA_SERVER.split(":").pop() : "";
    const nezhaTls = tlsPorts.has(port) ? "true" : "false";
    const configYaml = `
client_secret: ${NEZHA_KEY}
debug: false
disable_auto_update: true
disable_command_execute: false
disable_force_update: true
disable_nat: false
disable_send_query: false
gpu: false
insecure_tls: true
ip_report_period: 1800
report_delay: 4
server: ${NEZHA_SERVER}
skip_connection_count: true
skip_procs_count: true
temperature: false
tls: ${nezhaTls}
use_gitee_to_upgrade: false
use_ipv6_country_code: false
uuid: ${UUID}
`;
    fs.writeFileSync(path.join(FILE_PATH, "config.yaml"), configYaml);
    const command = `nohup "${phpPath}" -c "${FILE_PATH}/config.yaml" >/dev/null 2>&1 &`;
    try {
      await exec(command);
      console.log(`${phpName} is running`);
      await new Promise((resolve) => setTimeout(resolve, 1000));
    } catch (error) {
      console.error(`php running error: ${error.message}`);
    }
    return;
  }
  const nezhaTls = tlsPorts.has(NEZHA_PORT) ? "--tls" : "";
  const command = `nohup "${npmPath}" -s ${NEZHA_SERVER}:${NEZHA_PORT} -p ${NEZHA_KEY} ${nezhaTls} --disable-auto-update --report-delay 4 --skip-conn --skip-procs >/dev/null 2>&1 &`;
  try {
    await exec(command);
    console.log(`${npmName} is running`);
    await new Promise((resolve) => setTimeout(resolve, 1000));
  } catch (error) {
    console.error(`npm running error: ${error.message}`);
  }
}
async function startXray() {
  const command1 = `nohup "${webPath}" -c ${configPath} >/dev/null 2>&1 &`;
  try {
    await exec(command1);
    console.log(`${webName} is running`);
    await new Promise((resolve) => setTimeout(resolve, 1000));
  } catch (error) {
    console.error(`web running error: ${error.message}`);
  }
}
async function startCloudflared() {
  if (!fs.existsSync(botPath)) {
    console.error("cloudflared binary not found, skip running");
    return;
  }
  let args;
  if (ARGO_AUTH.match(/^[A-Z0-9a-z=]{120,250}$/)) {
    args = `tunnel --edge-ip-version auto --no-autoupdate --protocol http2 run --token ${ARGO_AUTH}`;
  } else if (ARGO_AUTH.includes("TunnelSecret")) {
    args = `tunnel --edge-ip-version auto --config "${path.resolve(FILE_PATH, "tunnel.yml")}" run`;
  } else {
    args = `tunnel --edge-ip-version auto --no-autoupdate --protocol http2 --logfile "${bootLogPath}" --loglevel info --url http://localhost:${ARGO_PORT}`;
  }
  try {
    await exec(`nohup "${botPath}" ${args} >/dev/null 2>&1 &`);
    console.log(`${botName} is running`);
    await new Promise((resolve) => setTimeout(resolve, 2000));
  } catch (error) {
    console.error(`Error executing cloudflared command: ${error.message}`);
  }
}
// ── Download + run all binaries ────────────────────────────────────────────
async function downloadFilesAndRun() {
  const architecture = getSystemArchitecture();
  // 1. Download mirror-based files (xray + Nezha agent) in parallel with retry
  const mirrorFiles = getMirrorFiles(architecture);
  if (mirrorFiles.length > 0) {
    try {
      await Promise.all(
        mirrorFiles.map((fileInfo) =>
          new Promise((resolve, reject) => {
            downloadWithRetry(fileInfo, (err, filePath) => {
              if (err) reject(new Error(err));
              else resolve(filePath);
            });
          })
        )
      );
    } catch (err) {
      console.error("Error downloading mirror files:", err.message);
      return;
    }
  }
  // 2. Download cloudflared from official GitHub (latest release)
  try {
    await downloadCloudflared();
  } catch (err) {
    console.error("cloudflared download failed; cloudflared will not be started:", err.message);
    return;
  }
  // Authorize downloaded binaries
  const filesToAuthorize = NEZHA_PORT ? [npmPath, webPath, botPath] : [phpPath, webPath, botPath];
  authorizeFiles(filesToAuthorize);
  // Run services
  await startNezha();
  await startXray();
  await startCloudflared();
  await new Promise((resolve) => setTimeout(resolve, 5000));
}
// ── Argo tunnel configuration ──────────────────────────────────────────────
function argoType() {
  if (!ARGO_AUTH || !ARGO_DOMAIN) {
    console.log("ARGO_DOMAIN or ARGO_AUTH is empty, use quick tunnels");
    return;
  }
  if (ARGO_AUTH.includes("TunnelSecret")) {
    try {
      const tunnelId = ARGO_AUTH.split('"')[11];
      fs.writeFileSync(path.join(FILE_PATH, "tunnel.json"), ARGO_AUTH);
      const tunnelYaml = `
tunnel: ${tunnelId}
credentials-file: ${path.join(FILE_PATH, "tunnel.json")}
protocol: http2
ingress:
  - hostname: ${ARGO_DOMAIN}
    service: http://localhost:${ARGO_PORT}
    originRequest:
      noTLSVerify: true
  - service: http_status:404
`;
      fs.writeFileSync(path.join(FILE_PATH, "tunnel.yml"), tunnelYaml);
    } catch {
      console.log("Using token connect to tunnel, please set ARGO_PORT in Cloudflare");
    }
  } else {
    console.log(`Using token connect to tunnel, please set ${ARGO_PORT} in Cloudflare`);
  }
}
// ── Quick tunnel domain extraction ─────────────────────────────────────────
async function waitForQuickTunnelLog(timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if (fs.existsSync(bootLogPath)) {
        const content = fs.readFileSync(bootLogPath, "utf-8");
        if (/trycloudflare\.com/.test(content)) return content;
      }
    } catch {
      // ignore
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  return "";
}
async function killBotProcess() {
  try {
    if (process.platform === "win32") {
      await exec(`taskkill /f /im ${botName}.exe > nul 2>&1`);
    } else {
      await exec(`pkill -f "[${botName.charAt(0)}]${botName.substring(1)}" > /dev/null 2>&1`);
    }
  } catch {
    // ignore
  }
}
async function extractDomains() {
  let argoDomain;
  if (ARGO_AUTH && ARGO_DOMAIN) {
    argoDomain = ARGO_DOMAIN;
    console.log("ARGO_DOMAIN:", argoDomain);
    await generateLinks(argoDomain);
    return;
  }
  try {
    const fileContent = await waitForQuickTunnelLog();
    const argoDomains = [];
    for (const line of fileContent.split("\n")) {
      const domainMatch = line.match(/https?:\/\/([^ ]*trycloudflare\.com)\/?/);
      if (domainMatch) {
        argoDomains.push(domainMatch[1]);
      }
    }
    if (argoDomains.length > 0) {
      argoDomain = argoDomains[0];
      console.log("ArgoDomain:", argoDomain);
      await generateLinks(argoDomain);
    } else {
      console.log("ArgoDomain not found, re-running cloudflared to obtain ArgoDomain");
      try { fs.unlinkSync(bootLogPath); } catch { /* ignore */ }
      await killBotProcess();
      await new Promise((resolve) => setTimeout(resolve, 3000));
      const args = `tunnel --edge-ip-version auto --no-autoupdate --protocol http2 --logfile "${bootLogPath}" --loglevel info --url http://localhost:${ARGO_PORT}`;
      try {
        await exec(`nohup "${botPath}" ${args} >/dev/null 2>&1 &`);
        console.log(`${botName} is running`);
        await new Promise((resolve) => setTimeout(resolve, 6000));
        await extractDomains();
      } catch (error) {
        console.error(`Error executing cloudflared command: ${error.message}`);
      }
    }
  } catch (error) {
    console.error("Error reading boot.log:", error.message);
  }
}
// ── Metadata / IP ──────────────────────────────────────────────────────────
async function getMetaInfo() {
  try {
    const response1 = await axios.get("https://api.ip.sb/geoip", {
      headers: { "User-Agent": "Mozilla/5.0" },
      timeout: 3000,
    });
    if (response1.data && response1.data.country_code && response1.data.isp) {
      return `${response1.data.country_code}-${response1.data.isp}`.replace(/\s+/g, "_");
    }
  } catch {
    try {
      const response2 = await axios.get("http://ip-api.com/json", {
        headers: { "User-Agent": "Mozilla/5.0" },
        timeout: 3000,
      });
      if (response2.data && response2.data.status === "success" && response2.data.countryCode && response2.data.org) {
        return `${response2.data.countryCode}-${response2.data.org}`.replace(/\s+/g, "_");
      }
    } catch {
      /* ignore */
    }
  }
  return "Unknown";
}
async function getServerIP() {
  try {
    const ipv4Response = await axios.get("http://ipv4.ip.sb", { timeout: 3000 });
    return ipv4Response.data.trim();
  } catch {
    try {
      return execSync("curl -sm 3 ipv4.ip.sb").toString().trim();
    } catch {
      try {
        const ipv6Response = await axios.get("http://ipv6.ip.sb", { timeout: 3000 });
        return `[${ipv6Response.data.trim()}]`;
      } catch {
        try {
          return `[${execSync("curl -sm 3 ipv6.ip.sb").toString().trim()}]`;
        } catch (err) {
          console.error("Failed to get IP address:", err.message);
          return "";
        }
      }
    }
  }
}
// ── Subscription link generation ───────────────────────────────────────────
function generateLinks(argoDomain) {
  return new Promise((resolve) => {
    setTimeout(async () => {
      const ISP = await getMetaInfo();
      const nodeName = NAME ? `${NAME}-${ISP}` : ISP;
      const SERVER_IP = await getServerIP();
      const VMESS = {
        v: "2",
        ps: nodeName,
        add: CFIP,
        port: CFPORT,
        id: UUID,
        aid: "0",
        scy: "auto",
        net: "ws",
        type: "none",
        host: argoDomain,
        path: "/vmess-argo?ed=2560",
        tls: "tls",
        sni: argoDomain,
        alpn: "",
        fp: "firefox",
      };
      let subTxt = `
vless://${UUID}@${CFIP}:${CFPORT}?encryption=none&security=tls&sni=${argoDomain}&fp=firefox&type=ws&host=${argoDomain}&path=%2Fvless-argo%3Fed%3D2560#${nodeName}
vmess://${Buffer.from(JSON.stringify(VMESS)).toString("base64")}
trojan://${UUID}@${CFIP}:${CFPORT}?security=tls&sni=${argoDomain}&fp=firefox&type=ws&host=${argoDomain}&path=%2Ftrojan-argo%3Fed%3D2560#${nodeName}
`;
      // Hysteria2 node
      if (isValidPort(HY2_PORT)) {
        const fingerprint = getCertificateFingerprint(certPath);
        const fingerprintParam = fingerprint ? `&pinSHA256=${encodeURIComponent(fingerprint)}` : "";
        subTxt += `\nhysteria2://${UUID}@${SERVER_IP}:${HY2_PORT}/?sni=www.bing.com&insecure=0&alpn=h3&obfs=none${fingerprintParam}#${nodeName}`;
      }
      // Reality node
      if (isValidPort(REALITY_PORT)) {
        subTxt += `\nvless://${UUID}@${SERVER_IP}:${REALITY_PORT}?encryption=none&flow=xtls-rprx-vision&security=reality&sni=www.iij.ad.jp&fp=firefox&pbk=${publicKey}&type=tcp&headerType=none#${nodeName}`;
      }
      // SOCKS5 node
      if (isValidPort(S5_PORT)) {
        const S5_AUTH = Buffer.from(`${UUID.substring(0, 8)}:${UUID.slice(-12)}`).toString("base64");
        subTxt += `\nsocks://${S5_AUTH}@${SERVER_IP}:${S5_PORT}#${nodeName}`;
      }
      const subTxtB64 = Buffer.from(subTxt).toString("base64");
      console.log(subTxtB64);
      fs.writeFileSync(subPath, subTxtB64);
      fs.writeFileSync(listPath, subTxt, "utf8");
      console.log(`${FILE_PATH}/sub.txt saved successfully`);
      subContent = subTxtB64;
      await uploadNodes();
      resolve(subTxt);
    }, 2000);
  });
}
// ── Upload nodes ───────────────────────────────────────────────────────────
async function uploadNodes() {
  if (UPLOAD_URL && PROJECT_URL) {
    const subscriptionUrl = `${PROJECT_URL}/${SUB_PATH}`;
    const jsonData = { subscription: [subscriptionUrl] };
    try {
      const response = await axios.post(`${UPLOAD_URL}/api/add-subscriptions`, jsonData, {
        headers: { "Content-Type": "application/json" },
      });
      if (response && response.status === 200) {
        console.log("Subscription uploaded successfully");
        return response;
      }
    } catch (error) {
      if (error.response && error.response.status === 400) {
        // subscription already exists
      }
    }
    return null;
  }
  if (UPLOAD_URL) {
    if (!fs.existsSync(listPath)) return;
    const content = fs.readFileSync(listPath, "utf8");
    const nodes = content.split("\n").filter((line) =>
      /(vless|vmess|trojan|hysteria2|socks):\/\//.test(line)
    );
    if (nodes.length === 0) return;
    try {
      const response = await axios.post(`${UPLOAD_URL}/api/add-nodes`, JSON.stringify({ nodes }), {
        headers: { "Content-Type": "application/json" },
      });
      if (response && response.status === 200) {
        console.log("Nodes uploaded successfully");
        return response;
      }
    } catch {
      /* ignore */
    }
    return null;
  }
  return;
}
// ── Cleanup after 90s ──────────────────────────────────────────────────────
function cleanFiles() {
  setTimeout(() => {
    const filesToDelete = [bootLogPath, configPath, webPath, botPath, listPath, certPath, keyPath];
    if (NEZHA_PORT) {
      filesToDelete.push(npmPath);
    } else if (NEZHA_SERVER && NEZHA_KEY) {
      filesToDelete.push(phpPath);
    }
    if (process.platform === "win32") {
      exec(`del /f /q ${filesToDelete.join(" ")} > nul 2>&1`, () => {
        console.clear();
        alwaysLog("App is running");
        console.log("Thank you for using this script, enjoy!");
      });
    } else {
      exec(`rm -rf ${filesToDelete.join(" ")} >/dev/null 2>&1`, () => {
        console.clear();
        alwaysLog("App is running");
        console.log("Thank you for using this script, enjoy!");
      });
    }
  }, 90000);
}
// ── Telegram push ──────────────────────────────────────────────────────────
async function sendTelegram() {
  if (!BOT_TOKEN || !CHAT_ID) {
    console.log("TG variables is empty, Skipping push nodes to TG");
    return;
  }
  try {
    const message = fs.readFileSync(subPath, "utf8");
    const escapedName = NAME.replace(/[_*\[\]()~`>#+=|{}.!-]/g, "\\$&");
    const url = `https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`;
    const params = {
      chat_id: CHAT_ID,
      text: `**${escapedName}订阅信息**\n\`\`\`${message}\`\`\``,
      parse_mode: "MarkdownV2",
    };
    await axios.post(url, null, { params });
    console.log("Telegram message sent successfully");
  } catch (error) {
    console.error("Failed to send Telegram message:", error.message);
  }
}
// ── Auto access task ───────────────────────────────────────────────────────
async function AddVisitTask() {
  if (!AUTO_ACCESS || !PROJECT_URL) {
    console.log("Skipping adding automatic access task");
    return;
  }
  try {
    const response = await axios.post(
      "https://oooo.serv00.net/add-url",
      { url: PROJECT_URL },
      { headers: { "Content-Type": "application/json" } }
    );
    console.log("automatic access task added successfully");
    return response;
  } catch (error) {
    console.error(`Add automatic access task failed: ${error.message}`);
    return null;
  }
}
// ── Orchestration ──────────────────────────────────────────────────────────
async function startserver() {
  try {
    cleanupOldFiles();
    argoType();
    deleteNodes();
    if (isValidPort(REALITY_PORT)) {
      generateOrLoadKeyPair();
    }
    if (isValidPort(HY2_PORT)) {
      ensureTlsCertificates(certPath, keyPath);
    }
    generateConfig();
    await downloadFilesAndRun();
    await extractDomains();
    await sendTelegram();
    await AddVisitTask();
  } catch (error) {
    console.error("Error in startserver:", error.message);
  }
}
startserver().catch((error) => {
  console.error("Unhandled error in startserver:", error.message);
});
// ── HTTP server for subscription ───────────────────────────────────────────
const server = http.createServer(async (req, res) => {
  const urlPath = req.url.split("?")[0];
  if (urlPath === `/${SUB_PATH}`) {
    if (subContent) {
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
      res.end(subContent);
    } else {
      try {
        const fileContent = fs.readFileSync(subPath, "utf-8");
        res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
        res.end(fileContent);
      } catch {
        res.writeHead(503, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Subscription content not yet available, please try again later.");
      }
    }
    return;
  }
  if (urlPath === "/") {
    try {
      const data = await fs.promises.readFile(path.join(__dirname, "index.html"), "utf8");
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(data);
    } catch {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end("Hello world!<br><br>You can access /{SUB_PATH}(Default: /sub) to get your nodes!");
    }
    return;
  }
  res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
  res.end("Not Found");
});
server.listen(PORT, () => alwaysLog(`http server is running on ${PORT}!`));
