import { DEFAULT_GITHUB_REPO, FEEDBACK_WEBHOOK_URL } from '../../site.config.ts';

interface Env {
  GITHUB_TOKEN?: string;
  GITHUB_REPO?: string;
  FEEDBACK_WEBHOOK_URL?: string;
  IS_LOCAL_DEV?: string;
}

interface IncomingScreenshot {
  id?: string;
  name?: string;
  mimeType?: string;
  dataUrl?: string;
  width?: number;
  height?: number;
  sizeBytes?: number;
  source?: string;
}

interface FeedbackRequestPayload {
  id?: string;
  createdAt?: string;
  trigger?: 'manual' | 'auto-fatal';
  category?: string;
  title?: string;
  labels?: string[];
  userComment?: string;
  markdownBody?: string;
  targetRepo?: string;
  environment?: Record<string, unknown>;
  snapshot?: Record<string, unknown>;
  screenshots?: IncomingScreenshot[];
}

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Content-Type': 'application/json; charset=utf-8',
};

function extractBase64Content(dataUrl: string): string {
  const commaIdx = dataUrl.indexOf(',');
  return commaIdx >= 0 ? dataUrl.slice(commaIdx + 1).trim() : dataUrl.trim();
}

function base64ToUint8Array(b64: string): Uint8Array {
  const binaryStr = atob(b64);
  const bytes = new Uint8Array(binaryStr.length);
  for (let i = 0; i < binaryStr.length; i++) {
    bytes[i] = binaryStr.charCodeAt(i);
  }
  return bytes;
}

export async function handleFeedbackRequest(request: Request, env: Env = {}): Promise<Response> {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  if (request.method !== 'POST') {
    return new Response(JSON.stringify({ ok: false, error: 'Method Not Allowed' }), {
      status: 405,
      headers: CORS_HEADERS,
    });
  }

  let payload: FeedbackRequestPayload;
  try {
    payload = (await request.json()) as FeedbackRequestPayload;
  } catch {
    return new Response(JSON.stringify({ ok: false, error: 'Invalid JSON payload' }), {
      status: 400,
      headers: CORS_HEADERS,
    });
  }

  const title = payload.title || '[Feedback] Köppen Guessr Report';
  let markdownBody = payload.markdownBody || JSON.stringify(payload, null, 2);
  const labels = Array.isArray(payload.labels) ? payload.labels : ['user-feedback'];
  const screenshots = Array.isArray(payload.screenshots)
    ? payload.screenshots.filter((s) => typeof s?.dataUrl === 'string' && s.dataUrl.startsWith('data:image/')).slice(0, 3)
    : [];

  // 1. Emit structured log for Cloudflare Pages Real-Time Function Logs in production
  if (!env.IS_LOCAL_DEV) {
    console.log(
      JSON.stringify({
        type: 'KOPPEN_GUESSR_FEEDBACK_REPORT',
        id: payload.id,
        createdAt: payload.createdAt || new Date().toISOString(),
        trigger: payload.trigger,
        category: payload.category,
        title,
        userComment: payload.userComment,
        screenshotCount: screenshots.length,
        environment: payload.environment,
        snapshot: payload.snapshot,
      })
    );
  }

  const deliveredChannels: string[] = ['cloudflare-log'];

  // 2. If GITHUB_TOKEN & GITHUB_REPO are configured, create a GitHub Issue invisibly in the background
  const githubToken = env.GITHUB_TOKEN;
  const rawRepo = (env.GITHUB_REPO || payload.targetRepo || DEFAULT_GITHUB_REPO || '').trim();
  const githubRepo = rawRepo
    .replace(/^https?:\/\/(www\.)?github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '')
    .split('/')
    .slice(0, 2)
    .join('/');

  if (githubToken && githubRepo && githubRepo.includes('/')) {
    const ghHeaders = {
      Authorization: `Bearer ${githubToken}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'User-Agent': 'Koppen-Guessr-Cloudflare-Pages',
      'X-GitHub-Api-Version': '2022-11-28',
    };

    const uploadedImageMarkdowns: string[] = [];
    const fallbackDataUrlScreenshots: IncomingScreenshot[] = [];

    // Try uploading attached screenshots to repository (.feedback-screenshots/) so they render inline in the Issue
    for (let idx = 0; idx < screenshots.length; idx++) {
      const shot = screenshots[idx];
      if (!shot.dataUrl) continue;
      const b64 = extractBase64Content(shot.dataUrl);
      const ext = shot.mimeType === 'image/png' ? 'png' : 'jpg';
      const safeId = (payload.id || `fb_${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g, '');
      const filePath = `.feedback-screenshots/${safeId}_${idx + 1}.${ext}`;

      try {
        const uploadRes = await fetch(
          `https://api.github.com/repos/${githubRepo}/contents/${filePath}`,
          {
            method: 'PUT',
            headers: ghHeaders,
            body: JSON.stringify({
              message: `chore(feedback): attach screenshot ${safeId}_${idx + 1}.${ext}`,
              content: b64,
            }),
          }
        );

        if (uploadRes.ok) {
          const uploadJson = (await uploadRes.json().catch(() => ({}))) as {
            content?: { download_url?: string; html_url?: string };
          };
          const imageUrl =
            uploadJson.content?.download_url ||
            (uploadJson.content?.html_url ? `${uploadJson.content.html_url}?raw=true` : null);
          if (imageUrl) {
            const label = shot.name || `Screenshot #${idx + 1}`;
            const dim = shot.width && shot.height ? ` (${shot.width}×${shot.height})` : '';
            uploadedImageMarkdowns.push(`### ${idx + 1}. ${label}${dim}\n![${label}](${imageUrl})`);
            continue;
          }
        }
      } catch {
        // Fallback to comment attachment below
      }
      fallbackDataUrlScreenshots.push(shot);
    }

    if (uploadedImageMarkdowns.length > 0) {
      markdownBody += `\n\n## 6. 添付スクリーンショット (${uploadedImageMarkdowns.length}枚)\n${uploadedImageMarkdowns.join('\n\n')}\n`;
    } else if (fallbackDataUrlScreenshots.length > 0) {
      markdownBody += `\n\n## 6. 添付スクリーンショット (${fallbackDataUrlScreenshots.length}枚)\n※ スクリーンショット画像データは本Issueのコメント欄に添付されています。\n`;
    }

    try {
      let ghRes = await fetch(`https://api.github.com/repos/${githubRepo}/issues`, {
        method: 'POST',
        headers: ghHeaders,
        body: JSON.stringify({
          title,
          body: markdownBody,
          labels,
        }),
      });

      if (!ghRes.ok) {
        // Retry without labels in case repository doesn't permit custom label creation
        ghRes = await fetch(`https://api.github.com/repos/${githubRepo}/issues`, {
          method: 'POST',
          headers: ghHeaders,
          body: JSON.stringify({
            title,
            body: markdownBody,
          }),
        });
      }

      if (ghRes.ok) {
        deliveredChannels.push('github-issues');
        const createdIssue = (await ghRes.json().catch(() => ({}))) as { number?: number };

        // If Contents API was not available (e.g. token only has Issues scope), attach base64 Data URIs as Issue comments
        if (createdIssue.number && fallbackDataUrlScreenshots.length > 0) {
          for (let idx = 0; idx < fallbackDataUrlScreenshots.length; idx++) {
            const shot = fallbackDataUrlScreenshots[idx];
            if (!shot.dataUrl) continue;
            const safeDataUrl = shot.dataUrl.slice(0, 62000);
            const commentBody = [
              `### 添付スクリーンショット #${idx + 1}: ${shot.name || 'screenshot.jpg'} (${shot.width || '?'}×${shot.height || '?'})`,
              `> ヒント: ` +
                '`GITHUB_TOKEN` に `Contents: Read and write` 権限を付与すると、Issue本文内に画像として直接プレビュー表示されます。以下のData URIをブラウザのアドレスバーに貼り付けると画像を表示できます。',
              `<details><summary>画像データ (Data URI) を展開</summary>\n\n\`\`\`text\n${safeDataUrl}\n\`\`\`\n</details>`,
            ].join('\n\n');

            await fetch(
              `https://api.github.com/repos/${githubRepo}/issues/${createdIssue.number}/comments`,
              {
                method: 'POST',
                headers: ghHeaders,
                body: JSON.stringify({ body: commentBody }),
              }
            ).catch(() => null);
          }
        }
      } else {
        console.error('GitHub Issue creation failed:', ghRes.status, await ghRes.text());
      }
    } catch (err) {
      console.error('GitHub API request error:', err);
    }
  }

  // 3. If FEEDBACK_WEBHOOK_URL is configured, forward the report (+ screenshots) to the webhook
  const webhookUrl = (env.FEEDBACK_WEBHOOK_URL || FEEDBACK_WEBHOOK_URL || '').trim();
  if (webhookUrl) {
    try {
      const isDiscord = webhookUrl.includes('discord.com/api/webhooks');
      if (isDiscord && screenshots.length > 0 && typeof FormData !== 'undefined') {
        const formData = new FormData();
        formData.append(
          'payload_json',
          JSON.stringify({
            username: 'Köppen Guessr Feedback',
            content: `**${title}**\n\`\`\`markdown\n${markdownBody.slice(0, 1800)}\n\`\`\``,
          })
        );
        screenshots.forEach((shot, idx) => {
          if (!shot.dataUrl) return;
          const bytes = base64ToUint8Array(extractBase64Content(shot.dataUrl));
          const blob = new Blob([bytes.buffer as ArrayBuffer], { type: shot.mimeType || 'image/jpeg' });
          formData.append(`files[${idx}]`, blob, shot.name || `screenshot_${idx + 1}.jpg`);
        });
        const whRes = await fetch(webhookUrl, {
          method: 'POST',
          body: formData,
        });
        if (whRes.ok) {
          deliveredChannels.push('webhook');
        }
      } else {
        const webhookBody = isDiscord
          ? JSON.stringify({
              username: 'Köppen Guessr Feedback',
              content: `**${title}**\n\`\`\`markdown\n${markdownBody.slice(0, 1850)}\n\`\`\``,
            })
          : JSON.stringify(payload);

        const whRes = await fetch(webhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: webhookBody,
        });
        if (whRes.ok) {
          deliveredChannels.push('webhook');
        }
      }
    } catch (err) {
      console.error('Webhook delivery error:', err);
    }
  }

  return new Response(
    JSON.stringify({
      ok: true,
      id: payload.id,
      channel: deliveredChannels.join('+'),
    }),
    {
      status: 200,
      headers: CORS_HEADERS,
    }
  );
}

export const onRequest = async (context: {
  request: Request;
  env: Env;
}): Promise<Response> => {
  return handleFeedbackRequest(context.request, context.env);
};
