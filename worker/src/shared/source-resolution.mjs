import {noteRedirectChain} from './xhs-note-route.mjs';
import { documentBlock } from './douyin-source.mjs';
import { barrier, xhsDocumentBlock } from "./browser.mjs";
import { sourceIdentity } from "./scanner.mjs";

export class ActionRequired extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}
const shortHosts = {
  douyin: ["v.douyin.com"],
  xiaohongshu: ["xhslink.com", "www.xhslink.com"],
};
const allowedHosts = {
  douyin: ["douyin.com", "www.douyin.com", "www.iesdouyin.com", "iesdouyin.com", "v.douyin.com"],
  xiaohongshu: [
    "xiaohongshu.com",
    "www.xiaohongshu.com",
    "xhslink.com",
    "www.xhslink.com",
  ],
};

export async function resolveSource(
  page,
  source,
  { signal, timeoutMs = 15000 } = {},
) {
  const xhs=source.platform==='xiaohongshu';
  const reason=code=>xhs?code:'input_required';
  const start = new URL(source.url);
  const slide=/^\/share\/slides\/(\d+)\/?$/.exec(start.pathname);
  if(source.platform==='douyin'&&['iesdouyin.com','www.iesdouyin.com'].includes(start.hostname)&&slide)return {...source,url:`https://www.douyin.com/note/${slide[1]}`};
  if (!shortHosts[source.platform]?.includes(start.hostname)) return source;
  const notes=xhs&&source.kind==='single'?noteRedirectChain(start):null;
  const hostAllowed=u=>allowedHosts[source.platform].includes(u.hostname)||!!notes&&u.hostname==='www.rednote.com';
  let rejected = false,
    navigations = 0;
  // Chromium's Fetch domain reports each redirect hop separately. Playwright's
  // route API only handles the first URL in some redirected navigation chains.
  const guard = await page.context().newCDPSession(page);
  const { frameTree } = await guard.send("Page.getFrameTree");
  const paused = async (event) => {
    let target;
    try {
      target = new URL(event.request.url);
    } catch {}
    if (
      event.frameId === frameTree.frame.id &&
      (++navigations > 5 ||
        !target ||
        !["http:", "https:"].includes(target.protocol) ||
        target.username ||
        target.password ||
        target.port ||
        !hostAllowed(target) || rejected || (notes&&!notes.allow(target,event)))
    ) {
      rejected = true;
      await guard
        .send("Fetch.failRequest", {
          requestId: event.requestId,
          errorReason: "BlockedByClient",
        })
        .catch(() => {});
    } else
      await guard
        .send("Fetch.continueRequest", { requestId: event.requestId })
        .catch(() => {});
  };
  guard.on("Fetch.requestPaused", paused);
  await guard.send("Fetch.enable", {
    patterns: [
      { urlPattern: "*", resourceType: "Document", requestStage: "Request" },
    ],
  });
  try {
    signal?.throwIfAborted();
    const deadline = Date.now() + timeoutMs;
    const response=await page.goto(source.url, {
      waitUntil: "domcontentloaded",
      timeout: timeoutMs,
    });
    const restricted=xhs?xhsDocumentBlock(response?.status?.()):documentBlock(response);
    if(restricted)throw new ActionRequired(restricted,'The short link requires manual attention.');
    while (Date.now() < deadline) {
      signal?.throwIfAborted();
      const current = new URL(page.url());
      if (rejected || !hostAllowed(current) || (notes&&!notes.matches(current)))
        throw new ActionRequired(
          reason('xhs_share_redirect'),
          "The short link left its allowed platform; no content was accepted.",
        );
      const blocked = await barrier(page);
      if (blocked)
        throw new ActionRequired(
          ["auth_required", "challenge", "rate_limited"].includes(blocked)
            ? blocked
            : reason(blocked==='unavailable'?'work_unavailable':'xhs_share_wrong_page'),
          "Short-link resolution requires manual attention.",
        );
      if (!shortHosts[source.platform].includes(current.hostname)) {
        const final = { ...source, url: current.href };
        const identity = sourceIdentity(final);
        const dy = source.platform === "douyin";
        const profilePath = dy
          ? /^\/user\/[A-Za-z0-9_-]+\/?$/
          : /^\/user\/profile\/[A-Za-z0-9_-]+\/?$/;
        const detailPath = dy
          ? /^\/(?:share\/)?(?:video|note|slides)\/\d+\/?$/
          : /^\/(?:explore|discovery\/item|search_result)\/[A-Za-z0-9_-]+\/?$|^\/user\/profile\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\/?$/;
        const validDetail =
          detailPath.test(current.pathname) ||
          (dy &&
            profilePath.test(current.pathname) &&
            /^\d+$/.test(current.searchParams.get("modal_id") ?? ""));
        if (
          (source.kind === "single" && (!identity.work || !validDetail)) ||
          (source.kind === "profile" &&
            (!identity.subject ||
              identity.work ||
              !profilePath.test(current.pathname))) ||
          !["single", "profile"].includes(source.kind)
        )
          throw new ActionRequired(
            reason('xhs_share_wrong_page'),
            "The short link did not resolve to the requested source type.",
          );
        if(dy&&/^\/share\/slides\/\d+\/?$/.test(current.pathname))return {...final,url:`https://www.douyin.com/note/${identity.work}`};
        return notes?notes.bind(final):final;
      }
      await page.waitForTimeout(100);
    }
    throw new ActionRequired(
      reason('xhs_share_timeout'),
      "The short link did not resolve within its bounded navigation window.",
    );
  } catch (error) {
    if (signal?.aborted) throw error;
    if (error instanceof ActionRequired) throw error;
    throw new ActionRequired(
      reason(rejected?'xhs_share_redirect':error?.name==='TimeoutError'?'xhs_share_timeout':'xhs_share_network'),
      "The short link could not be resolved safely.",
    );
  } finally {
    guard.off("Fetch.requestPaused", paused);
    await guard.send("Fetch.disable").catch(() => {});
    await guard.detach().catch(() => {});
  }
}
