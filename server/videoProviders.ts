import crypto from 'crypto';

export type VideoProviderType =
  | 'mux'
  | 'cloudflare_stream'
  | 'cloudfront_s3'
  | 'custom_hls'
  | 'direct';

export interface SubtitleTrackInput {
  file: string;
  label: string;
  kind?: string;
  default?: boolean;
}

export interface ProviderSourceInput {
  id: string;
  provider: VideoProviderType;
  assetId: string;
  playbackId?: string;
  streamType?: 'hls' | 'mp4' | 'iframe';
  tracks?: SubtitleTrackInput[];
  intro?: { start: number; end: number } | null;
  outro?: { start: number; end: number } | null;
  poster?: string;
}

export interface ProviderConfigStatus {
  provider: VideoProviderType;
  label: string;
  configured: boolean;
  signingConfigured: boolean;
  missingEnvVars: string[];
  optionalEnvVars: string[];
  notes: string;
}

export type AuthorizedResolveResult =
  | {
      ok: true;
      stream: {
        type: 'hls' | 'mp4' | 'iframe';
        hlsUrl?: string;
        videoUrl?: string;
        iframeUrl?: string;
        streamMode: 'direct';
        proxyReachable: boolean;
        verifiedPlayable: boolean;
        upstreamStatus?: number;
        provider: VideoProviderType;
        assetId: string;
        expiresAt?: string;
        tracks: SubtitleTrackInput[];
        intro: { start: number; end: number } | null;
        outro: { start: number; end: number } | null;
        poster?: string;
      };
    }
  | {
      ok: false;
      status: number;
      code: string;
      provider: VideoProviderType;
      error: string;
      missingEnvVars?: string[];
      remediation?: string;
    };

function isSafeExternalUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '0.0.0.0' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      host.endsWith('.internal')
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function normalizePem(raw?: string): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (trimmed.includes('-----BEGIN')) {
    return trimmed.replace(/\\n/g, '\n');
  }
  try {
    const decoded = Buffer.from(trimmed, 'base64').toString('utf8');
    if (decoded.includes('-----BEGIN')) {
      return decoded.trim();
    }
  } catch {
    // not base64
  }
  return '';
}

function toBase64Url(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function signRs256Jwt(payload: Record<string, unknown>, keyId: string, privatePem: string): string {
  const header = { alg: 'RS256', typ: 'JWT', kid: keyId };
  const encodedHeader = toBase64Url(JSON.stringify(header));
  const encodedPayload = toBase64Url(JSON.stringify(payload));
  const signingInput = `${encodedHeader}.${encodedPayload}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();
  const signature = signer.sign(privatePem);
  return `${signingInput}.${toBase64Url(signature)}`;
}

function sanitizeRelativeObjectKey(key: string): string | null {
  const clean = key.trim().replace(/^\/+/, '');
  if (!clean || clean.includes('..') || clean.includes('\\')) return null;
  if (!/^[a-zA-Z0-9._\-/]+$/.test(clean)) return null;
  return clean;
}

function parsePositiveTtl(raw: string | undefined, fallbackSeconds: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 60) return fallbackSeconds;
  return Math.min(Math.floor(n), 86400);
}

async function fetchWithTimeout(
  url: string,
  options: RequestInit = {},
  timeoutMs = 8000
): Promise<globalThis.Response> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function probeMediaUrl(
  mediaUrl: string,
  timeoutMs = 5000
): Promise<{ reachable: boolean; status?: number; contentType?: string }> {
  if (!isSafeExternalUrl(mediaUrl)) {
    return { reachable: false };
  }
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(mediaUrl, {
      method: 'GET',
      headers: { Range: 'bytes=0-1024', Accept: '*/*' },
      signal: controller.signal,
    });
    const status = res.status;
    const contentType = res.headers.get('content-type') || '';
    const reachable = status === 200 || status === 206;
    controller.abort();
    return { reachable, status, contentType };
  } catch {
    return { reachable: false };
  } finally {
    clearTimeout(timeoutId);
  }
}

function classifyHttpError(
  provider: VideoProviderType,
  status: number | undefined,
  assetId: string
): { code: string; error: string; remediation: string } {
  if (status === 403) {
    return {
      code: 'PROVIDER_FORBIDDEN',
      error: `Video asset "${assetId}" was rejected by ${provider} (HTTP 403).`,
      remediation:
        'Check provider API permissions, verify the signed URL has not expired, confirm signing key ID matches the active key, and verify your playback domain is allowlisted.',
    };
  }
  if (status === 404 || status === 410) {
    return {
      code: 'ASSET_NOT_FOUND',
      error: `Video asset "${assetId}" was not found on ${provider} (HTTP ${status}).`,
      remediation:
        'Confirm the asset/playback ID exists in your provider dashboard, has not been deleted, and matches this episode mapping.',
    };
  }
  return {
    code: 'PROVIDER_UNREACHABLE',
    error: status
      ? `Video host returned HTTP ${status} for asset "${assetId}".`
      : `Could not verify reachability for asset "${assetId}".`,
    remediation: 'Verify provider endpoint availability, DNS/CORS settings, and network connectivity.',
  };
}

export function getProvidersStatus(): ProviderConfigStatus[] {
  const muxHasApi = Boolean(process.env.MUX_TOKEN_ID && process.env.MUX_TOKEN_SECRET);
  const muxHasSigning = Boolean(
    process.env.MUX_SIGNING_KEY_ID && normalizePem(process.env.MUX_PRIVATE_KEY)
  );
  const muxMissing: string[] = [];
  if (!process.env.MUX_TOKEN_ID) muxMissing.push('MUX_TOKEN_ID');
  if (!process.env.MUX_TOKEN_SECRET) muxMissing.push('MUX_TOKEN_SECRET');

  const cfHasApi = Boolean(
    process.env.CLOUDFLARE_ACCOUNT_ID &&
      process.env.CLOUDFLARE_STREAM_API_TOKEN &&
      process.env.CLOUDFLARE_STREAM_CUSTOMER_SUBDOMAIN
  );
  const cfHasSigning = Boolean(
    process.env.CLOUDFLARE_STREAM_SIGNING_KEY_ID &&
      normalizePem(process.env.CLOUDFLARE_STREAM_SIGNING_KEY_PEM)
  );
  const cfMissing: string[] = [];
  if (!process.env.CLOUDFLARE_ACCOUNT_ID) cfMissing.push('CLOUDFLARE_ACCOUNT_ID');
  if (!process.env.CLOUDFLARE_STREAM_API_TOKEN) cfMissing.push('CLOUDFLARE_STREAM_API_TOKEN');
  if (!process.env.CLOUDFLARE_STREAM_CUSTOMER_SUBDOMAIN) {
    cfMissing.push('CLOUDFLARE_STREAM_CUSTOMER_SUBDOMAIN');
  }

  const cfDistDomain = process.env.CLOUDFRONT_DOMAIN;
  const cfKeyPairId = process.env.CLOUDFRONT_KEY_PAIR_ID;
  const cfPrivateKey = normalizePem(process.env.CLOUDFRONT_PRIVATE_KEY);
  const cloudfrontConfigured = Boolean(cfDistDomain && cfKeyPairId && cfPrivateKey);
  const cloudfrontMissing: string[] = [];
  if (!cfDistDomain) cloudfrontMissing.push('CLOUDFRONT_DOMAIN');
  if (!cfKeyPairId) cloudfrontMissing.push('CLOUDFRONT_KEY_PAIR_ID');
  if (!cfPrivateKey) cloudfrontMissing.push('CLOUDFRONT_PRIVATE_KEY');

  const customBaseUrl = process.env.CUSTOM_MEDIA_BASE_URL;
  const customConfigured = Boolean(customBaseUrl && isSafeExternalUrl(customBaseUrl));

  return [
    {
      provider: 'mux',
      label: 'Mux Video',
      configured: muxHasApi,
      signingConfigured: muxHasSigning,
      missingEnvVars: muxMissing,
      optionalEnvVars: ['MUX_SIGNING_KEY_ID', 'MUX_PRIVATE_KEY', 'MUX_PLAYBACK_TTL_SECONDS'],
      notes: 'Uses official Mux Video API + RS256 signed JWT playback URLs for private assets.',
    },
    {
      provider: 'cloudflare_stream',
      label: 'Cloudflare Stream',
      configured: cfHasApi,
      signingConfigured: cfHasSigning,
      missingEnvVars: cfMissing,
      optionalEnvVars: [
        'CLOUDFLARE_STREAM_SIGNING_KEY_ID',
        'CLOUDFLARE_STREAM_SIGNING_KEY_PEM',
        'CLOUDFLARE_STREAM_TTL_SECONDS',
      ],
      notes: 'Uses official Cloudflare Stream token API or local RS256 signed tokens for HLS.',
    },
    {
      provider: 'cloudfront_s3',
      label: 'Amazon S3 + CloudFront',
      configured: cloudfrontConfigured,
      signingConfigured: cloudfrontConfigured,
      missingEnvVars: cloudfrontMissing,
      optionalEnvVars: ['CLOUDFRONT_SIGNED_TTL_SECONDS', 'AWS_S3_BUCKET', 'AWS_REGION'],
      notes: 'Generates RSA-SHA1 CloudFront signed URLs for HLS (.m3u8) or MP4 objects.',
    },
    {
      provider: 'custom_hls',
      label: 'Custom Authorized HLS/MP4 Server',
      configured: customConfigured,
      signingConfigured: Boolean(process.env.CUSTOM_MEDIA_SIGNING_SECRET),
      missingEnvVars: customConfigured ? [] : ['CUSTOM_MEDIA_BASE_URL'],
      optionalEnvVars: [
        'CUSTOM_MEDIA_SIGNING_SECRET',
        'CUSTOM_MEDIA_API_KEY',
        'CUSTOM_MEDIA_TTL_SECONDS',
      ],
      notes: 'Serves authorized HLS/MP4 paths from your own origin with optional HMAC-SHA256 expiry signing.',
    },
    {
      provider: 'direct',
      label: 'Authorized Direct HTTPS URL',
      configured: true,
      signingConfigured: true,
      missingEnvVars: [],
      optionalEnvVars: [],
      notes: 'Accepts explicitly registered HTTPS HLS (.m3u8) or MP4 (.mp4) URLs owned/licensed by you.',
    },
  ];
}

async function resolveMux(source: ProviderSourceInput): Promise<AuthorizedResolveResult> {
  const tokenId = process.env.MUX_TOKEN_ID?.trim() || '';
  const tokenSecret = process.env.MUX_TOKEN_SECRET?.trim() || '';
  const signingKeyId = process.env.MUX_SIGNING_KEY_ID?.trim() || '';
  const privatePem = normalizePem(process.env.MUX_PRIVATE_KEY);
  const ttl = parsePositiveTtl(process.env.MUX_PLAYBACK_TTL_SECONDS, 3600);

  let playbackId = (source.playbackId || source.assetId || '').trim();
  let isSigned = Boolean(signingKeyId && privatePem);

  // If API credentials are configured, fetch authoritative asset metadata & playback policy
  if (tokenId && tokenSecret && source.assetId) {
    try {
      const auth = Buffer.from(`${tokenId}:${tokenSecret}`).toString('base64');
      const assetRes = await fetchWithTimeout(
        `https://api.mux.com/video/v1/assets/${encodeURIComponent(source.assetId)}`,
        {
          headers: {
            Authorization: `Basic ${auth}`,
            Accept: 'application/json',
          },
        },
        8000
      );

      if (assetRes.status === 401 || assetRes.status === 403) {
        return {
          ok: false,
          status: 403,
          code: 'PROVIDER_FORBIDDEN',
          provider: 'mux',
          error: `Mux rejected API authorization (HTTP ${assetRes.status}).`,
          remediation: 'Check MUX_TOKEN_ID and MUX_TOKEN_SECRET permissions in your Mux dashboard.',
        };
      }
      if (assetRes.status === 404 && !source.playbackId) {
        return {
          ok: false,
          status: 404,
          code: 'ASSET_NOT_FOUND',
          provider: 'mux',
          error: `Mux asset "${source.assetId}" was not found (HTTP 404).`,
          remediation: 'Verify the Mux asset ID or provide a valid playbackId for this episode.',
        };
      }
      if (assetRes.ok) {
        const json: any = await assetRes.json();
        const asset = json?.data;
        if (asset?.status && asset.status !== 'ready') {
          return {
            ok: false,
            status: 503,
            code: 'ASSET_NOT_READY',
            provider: 'mux',
            error: `Mux asset "${source.assetId}" is currently "${asset.status}" (not ready).`,
            remediation: 'Wait for Mux encoding to complete before playing this episode.',
          };
        }
        const firstPlayback = Array.isArray(asset?.playback_ids) ? asset.playback_ids[0] : null;
        if (firstPlayback?.id) {
          playbackId = firstPlayback.id;
          isSigned = firstPlayback.policy === 'signed';
        }
      }
    } catch {
      return {
        ok: false,
        status: 502,
        code: 'PROVIDER_UNREACHABLE',
        provider: 'mux',
        error: 'Could not reach the Mux API to verify this video asset.',
        remediation: 'Check network connectivity and retry.',
      };
    }
  } else if (!playbackId) {
    return {
      ok: false,
      status: 503,
      code: 'PROVIDER_NOT_CONFIGURED',
      provider: 'mux',
      error: 'Mux credentials or playback ID are missing.',
      missingEnvVars: ['MUX_TOKEN_ID', 'MUX_TOKEN_SECRET'],
      remediation: 'Configure MUX_TOKEN_ID and MUX_TOKEN_SECRET in environment variables.',
    };
  }

  let hlsUrl = `https://stream.mux.com/${encodeURIComponent(playbackId)}.m3u8`;
  let expiresAt: string | undefined;

  if (isSigned) {
    if (!signingKeyId || !privatePem) {
      return {
        ok: false,
        status: 403,
        code: 'SIGNING_KEY_MISSING',
        provider: 'mux',
        error: 'This Mux asset requires signed playback, but signing keys are not configured.',
        missingEnvVars: [
          ...(!signingKeyId ? ['MUX_SIGNING_KEY_ID'] : []),
          ...(!privatePem ? ['MUX_PRIVATE_KEY'] : []),
        ],
        remediation: 'Add MUX_SIGNING_KEY_ID and MUX_PRIVATE_KEY (PEM or base64 PEM) to server env vars.',
      };
    }
    const exp = Math.floor(Date.now() / 1000) + ttl;
    const token = signRs256Jwt({ sub: playbackId, aud: 'v', exp }, signingKeyId, privatePem);
    hlsUrl = `${hlsUrl}?token=${encodeURIComponent(token)}`;
    expiresAt = new Date(exp * 1000).toISOString();
  }

  const probe = await probeMediaUrl(hlsUrl, 5000);
  if (!probe.reachable && (probe.status === 403 || probe.status === 404 || probe.status === 410)) {
    const info = classifyHttpError('mux', probe.status, playbackId);
    return {
      ok: false,
      status: probe.status,
      code: info.code,
      provider: 'mux',
      error: info.error,
      remediation: info.remediation,
    };
  }

  return {
    ok: true,
    stream: {
      type: 'hls',
      hlsUrl,
      streamMode: 'direct',
      proxyReachable: probe.reachable,
      verifiedPlayable: probe.reachable,
      ...(probe.status ? { upstreamStatus: probe.status } : {}),
      provider: 'mux',
      assetId: source.assetId,
      ...(expiresAt ? { expiresAt } : {}),
      tracks: source.tracks || [],
      intro: source.intro || null,
      outro: source.outro || null,
      poster: source.poster,
    },
  };
}

async function resolveCloudflareStream(
  source: ProviderSourceInput
): Promise<AuthorizedResolveResult> {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim() || '';
  const apiToken = process.env.CLOUDFLARE_STREAM_API_TOKEN?.trim() || '';
  const rawSubdomain = process.env.CLOUDFLARE_STREAM_CUSTOMER_SUBDOMAIN?.trim() || '';
  const signingKeyId = process.env.CLOUDFLARE_STREAM_SIGNING_KEY_ID?.trim() || '';
  const signingPem = normalizePem(process.env.CLOUDFLARE_STREAM_SIGNING_KEY_PEM);
  const ttl = parsePositiveTtl(process.env.CLOUDFLARE_STREAM_TTL_SECONDS, 3600);

  const missing: string[] = [];
  if (!rawSubdomain) missing.push('CLOUDFLARE_STREAM_CUSTOMER_SUBDOMAIN');
  if (!signingKeyId && (!accountId || !apiToken)) {
    if (!accountId) missing.push('CLOUDFLARE_ACCOUNT_ID');
    if (!apiToken) missing.push('CLOUDFLARE_STREAM_API_TOKEN');
  }
  if (missing.length > 0) {
    return {
      ok: false,
      status: 503,
      code: 'PROVIDER_NOT_CONFIGURED',
      provider: 'cloudflare_stream',
      error: 'Cloudflare Stream credentials are not configured.',
      missingEnvVars: missing,
      remediation: `Set ${missing.join(', ')} in your environment variables to enable Cloudflare Stream playback.`,
    };
  }

  const host = rawSubdomain.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  const uid = source.assetId.trim();
  let playbackPathSegment = uid;
  let expiresAt: string | undefined;

  if (signingKeyId && signingPem) {
    const exp = Math.floor(Date.now() / 1000) + ttl;
    const token = signRs256Jwt({ sub: uid, kid: signingKeyId, exp }, signingKeyId, signingPem);
    playbackPathSegment = token;
    expiresAt = new Date(exp * 1000).toISOString();
  } else if (accountId && apiToken) {
    try {
      const metaRes = await fetchWithTimeout(
        `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/stream/${encodeURIComponent(uid)}`,
        {
          headers: {
            Authorization: `Bearer ${apiToken}`,
            Accept: 'application/json',
          },
        },
        8000
      );

      if (metaRes.status === 401 || metaRes.status === 403) {
        return {
          ok: false,
          status: 403,
          code: 'PROVIDER_FORBIDDEN',
          provider: 'cloudflare_stream',
          error: `Cloudflare Stream rejected API authorization (HTTP ${metaRes.status}).`,
          remediation: 'Verify CLOUDFLARE_STREAM_API_TOKEN has Stream:Read permission for this account.',
        };
      }
      if (metaRes.status === 404) {
        return {
          ok: false,
          status: 404,
          code: 'ASSET_NOT_FOUND',
          provider: 'cloudflare_stream',
          error: `Cloudflare Stream video "${uid}" was not found (HTTP 404).`,
          remediation: 'Confirm the video UID exists in Cloudflare Stream and is mapped to the right episode.',
        };
      }

      if (metaRes.ok) {
        const metaJson: any = await metaRes.json();
        const video = metaJson?.result;
        if (video && video.readyToStream === false) {
          return {
            ok: false,
            status: 503,
            code: 'ASSET_NOT_READY',
            provider: 'cloudflare_stream',
            error: `Cloudflare Stream video "${uid}" is still processing.`,
            remediation: 'Wait for Cloudflare Stream encoding to finish.',
          };
        }
        if (video?.requireSignedURLs) {
          const tokenRes = await fetchWithTimeout(
            `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/stream/${encodeURIComponent(uid)}/token`,
            {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${apiToken}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({ exp: Math.floor(Date.now() / 1000) + ttl }),
            },
            8000
          );
          if (!tokenRes.ok) {
            return {
              ok: false,
              status: tokenRes.status === 403 ? 403 : 502,
              code: 'SIGNING_FAILED',
              provider: 'cloudflare_stream',
              error: `Cloudflare Stream failed to issue a signed token (HTTP ${tokenRes.status}).`,
              remediation: 'Check CLOUDFLARE_STREAM_API_TOKEN permissions or configure local signing keys.',
            };
          }
          const tokenJson: any = await tokenRes.json();
          if (tokenJson?.result?.token) {
            playbackPathSegment = tokenJson.result.token;
            expiresAt = new Date(Date.now() + ttl * 1000).toISOString();
          }
        }
      }
    } catch {
      return {
        ok: false,
        status: 502,
        code: 'PROVIDER_UNREACHABLE',
        provider: 'cloudflare_stream',
        error: 'Could not reach Cloudflare Stream API.',
        remediation: 'Verify outbound network access and retry.',
      };
    }
  }

  const hlsUrl = `https://${host}/${playbackPathSegment}/manifest/video.m3u8`;
  const probe = await probeMediaUrl(hlsUrl, 5000);
  if (!probe.reachable && (probe.status === 403 || probe.status === 404 || probe.status === 410)) {
    const info = classifyHttpError('cloudflare_stream', probe.status, uid);
    return {
      ok: false,
      status: probe.status,
      code: info.code,
      provider: 'cloudflare_stream',
      error: info.error,
      remediation: info.remediation,
    };
  }

  return {
    ok: true,
    stream: {
      type: 'hls',
      hlsUrl,
      streamMode: 'direct',
      proxyReachable: probe.reachable,
      verifiedPlayable: probe.reachable,
      ...(probe.status ? { upstreamStatus: probe.status } : {}),
      provider: 'cloudflare_stream',
      assetId: uid,
      ...(expiresAt ? { expiresAt } : {}),
      tracks: source.tracks || [],
      intro: source.intro || null,
      outro: source.outro || null,
      poster: source.poster,
    },
  };
}

function signCloudFrontUrl(resourceUrl: string, keyPairId: string, privatePem: string, expiresEpoch: number): string {
  const policy = JSON.stringify({
    Statement: [
      {
        Resource: resourceUrl,
        Condition: {
          DateLessThan: { 'AWS:EpochTime': expiresEpoch },
        },
      },
    ],
  });
  const signer = crypto.createSign('RSA-SHA1');
  signer.update(policy);
  signer.end();
  const signature = signer
    .sign(privatePem)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/=/g, '_')
    .replace(/\//g, '~');

  const sep = resourceUrl.includes('?') ? '&' : '?';
  return `${resourceUrl}${sep}Expires=${expiresEpoch}&Signature=${encodeURIComponent(signature)}&Key-Pair-Id=${encodeURIComponent(keyPairId)}`;
}

async function resolveCloudFrontS3(
  source: ProviderSourceInput
): Promise<AuthorizedResolveResult> {
  const domain = (process.env.CLOUDFRONT_DOMAIN || '').trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  const keyPairId = (process.env.CLOUDFRONT_KEY_PAIR_ID || '').trim();
  const privatePem = normalizePem(process.env.CLOUDFRONT_PRIVATE_KEY);
  const ttl = parsePositiveTtl(process.env.CLOUDFRONT_SIGNED_TTL_SECONDS, 3600);

  const missing: string[] = [];
  if (!domain) missing.push('CLOUDFRONT_DOMAIN');
  if (!keyPairId) missing.push('CLOUDFRONT_KEY_PAIR_ID');
  if (!privatePem) missing.push('CLOUDFRONT_PRIVATE_KEY');
  if (missing.length > 0) {
    return {
      ok: false,
      status: 503,
      code: 'PROVIDER_NOT_CONFIGURED',
      provider: 'cloudfront_s3',
      error: 'Amazon S3 + CloudFront signing credentials are not configured.',
      missingEnvVars: missing,
      remediation: `Set ${missing.join(', ')} in environment variables to serve signed CloudFront streams.`,
    };
  }

  const key = sanitizeRelativeObjectKey(source.assetId);
  if (!key) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_ASSET_KEY',
      provider: 'cloudfront_s3',
      error: 'Invalid S3/CloudFront object key.',
      remediation: 'Use a clean relative path such as anime/one-piece/s01e01-sub/master.m3u8.',
    };
  }

  const baseUrl = `https://${domain}/${key}`;
  const expiresEpoch = Math.floor(Date.now() / 1000) + ttl;
  const signedUrl = signCloudFrontUrl(baseUrl, keyPairId, privatePem, expiresEpoch);
  const inferredType =
    source.streamType || (key.toLowerCase().endsWith('.mp4') ? 'mp4' : 'hls');

  const probe = await probeMediaUrl(signedUrl, 5000);
  if (!probe.reachable && (probe.status === 403 || probe.status === 404 || probe.status === 410)) {
    const info = classifyHttpError('cloudfront_s3', probe.status, key);
    return {
      ok: false,
      status: probe.status,
      code: info.code,
      provider: 'cloudfront_s3',
      error: info.error,
      remediation: info.remediation,
    };
  }

  return {
    ok: true,
    stream: {
      type: inferredType,
      ...(inferredType === 'mp4' ? { videoUrl: signedUrl } : { hlsUrl: signedUrl }),
      streamMode: 'direct',
      proxyReachable: probe.reachable,
      verifiedPlayable: probe.reachable,
      ...(probe.status ? { upstreamStatus: probe.status } : {}),
      provider: 'cloudfront_s3',
      assetId: key,
      expiresAt: new Date(expiresEpoch * 1000).toISOString(),
      tracks: source.tracks || [],
      intro: source.intro || null,
      outro: source.outro || null,
      poster: source.poster,
    },
  };
}

async function resolveCustomHls(
  source: ProviderSourceInput
): Promise<AuthorizedResolveResult> {
  const baseUrl = (process.env.CUSTOM_MEDIA_BASE_URL || '').trim().replace(/\/+$/, '');
  const signingSecret = (process.env.CUSTOM_MEDIA_SIGNING_SECRET || '').trim();
  const ttl = parsePositiveTtl(process.env.CUSTOM_MEDIA_TTL_SECONDS, 3600);

  if (!baseUrl || !isSafeExternalUrl(baseUrl)) {
    return {
      ok: false,
      status: 503,
      code: 'PROVIDER_NOT_CONFIGURED',
      provider: 'custom_hls',
      error: 'Custom authorized HLS/MP4 server base URL is not configured.',
      missingEnvVars: ['CUSTOM_MEDIA_BASE_URL'],
      remediation: 'Set CUSTOM_MEDIA_BASE_URL to your authorized HTTPS media origin.',
    };
  }

  const key = sanitizeRelativeObjectKey(source.assetId);
  if (!key) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_ASSET_KEY',
      provider: 'custom_hls',
      error: 'Invalid media asset path for custom HLS server.',
      remediation: 'Provide a clean relative path like series-slug/s01/ep01/master.m3u8.',
    };
  }

  let mediaUrl = `${baseUrl}/${key}`;
  let expiresAt: string | undefined;

  if (signingSecret) {
    const exp = Math.floor(Date.now() / 1000) + ttl;
    const sig = crypto
      .createHmac('sha256', signingSecret)
      .update(`${key}:${exp}`)
      .digest('hex');
    mediaUrl = `${mediaUrl}?exp=${exp}&sig=${sig}`;
    expiresAt = new Date(exp * 1000).toISOString();
  }

  const inferredType =
    source.streamType || (key.toLowerCase().endsWith('.mp4') ? 'mp4' : 'hls');
  const probe = await probeMediaUrl(mediaUrl, 5000);
  if (!probe.reachable && (probe.status === 403 || probe.status === 404 || probe.status === 410)) {
    const info = classifyHttpError('custom_hls', probe.status, key);
    return {
      ok: false,
      status: probe.status,
      code: info.code,
      provider: 'custom_hls',
      error: info.error,
      remediation: info.remediation,
    };
  }

  return {
    ok: true,
    stream: {
      type: inferredType,
      ...(inferredType === 'mp4' ? { videoUrl: mediaUrl } : { hlsUrl: mediaUrl }),
      streamMode: 'direct',
      proxyReachable: probe.reachable,
      verifiedPlayable: probe.reachable,
      ...(probe.status ? { upstreamStatus: probe.status } : {}),
      provider: 'custom_hls',
      assetId: key,
      ...(expiresAt ? { expiresAt } : {}),
      tracks: source.tracks || [],
      intro: source.intro || null,
      outro: source.outro || null,
      poster: source.poster,
    },
  };
}

async function resolveDirectAuthorized(
  source: ProviderSourceInput
): Promise<AuthorizedResolveResult> {
  const mediaUrl = source.assetId.trim();
  if (!mediaUrl || !isSafeExternalUrl(mediaUrl)) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_URL',
      provider: 'direct',
      error: 'Direct authorized media URL must be a valid public HTTP(S) URL.',
      remediation: 'Register a valid HTTPS HLS (.m3u8), MP4 (.mp4), or authorized embed URL.',
    };
  }

  const lowerPath = mediaUrl.toLowerCase().split('?')[0];
  const inferredType: 'hls' | 'mp4' | 'iframe' =
    source.streamType ||
    (lowerPath.endsWith('.mp4')
      ? 'mp4'
      : lowerPath.endsWith('.m3u8')
        ? 'hls'
        : 'iframe');

  if (inferredType === 'iframe') {
    return {
      ok: true,
      stream: {
        type: 'iframe',
        iframeUrl: mediaUrl,
        streamMode: 'direct',
        proxyReachable: true,
        verifiedPlayable: true,
        provider: 'direct',
        assetId: mediaUrl,
        tracks: source.tracks || [],
        intro: source.intro || null,
        outro: source.outro || null,
        poster: source.poster,
      },
    };
  }

  const probe = await probeMediaUrl(mediaUrl, 5000);
  if (!probe.reachable && (probe.status === 403 || probe.status === 404 || probe.status === 410)) {
    const info = classifyHttpError('direct', probe.status, mediaUrl);
    return {
      ok: false,
      status: probe.status,
      code: info.code,
      provider: 'direct',
      error: info.error,
      remediation: info.remediation,
    };
  }

  return {
    ok: true,
    stream: {
      type: inferredType,
      ...(inferredType === 'mp4' ? { videoUrl: mediaUrl } : { hlsUrl: mediaUrl }),
      streamMode: 'direct',
      proxyReachable: probe.reachable,
      verifiedPlayable: probe.reachable,
      ...(probe.status ? { upstreamStatus: probe.status } : {}),
      provider: 'direct',
      assetId: mediaUrl,
      tracks: source.tracks || [],
      intro: source.intro || null,
      outro: source.outro || null,
      poster: source.poster,
    },
  };
}

export async function resolveAuthorizedProviderSource(
  source: ProviderSourceInput
): Promise<AuthorizedResolveResult> {
  switch (source.provider) {
    case 'mux':
      return resolveMux(source);
    case 'cloudflare_stream':
      return resolveCloudflareStream(source);
    case 'cloudfront_s3':
      return resolveCloudFrontS3(source);
    case 'custom_hls':
      return resolveCustomHls(source);
    case 'direct':
      return resolveDirectAuthorized(source);
    default:
      return {
        ok: false,
        status: 400,
        code: 'UNKNOWN_PROVIDER',
        provider: source.provider,
        error: `Unsupported video provider "${String(source.provider)}".`,
        remediation: 'Use mux, cloudflare_stream, cloudfront_s3, custom_hls, or direct.',
      };
  }
}
