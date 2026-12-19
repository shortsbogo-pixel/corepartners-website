import { createFileRoute } from "@tanstack/react-router";
import { bindings } from "../../lib/bindings.server";
import {
  buildAnthropicModelParams,
  buildChatSystemBlocks,
  type ChatSystemBlock,
  maskSensitiveForChat,
  MAX_TOKENS,
  parseAnthropicSseLine,
  sanitizePagePath,
  selectChatModelRoute,
  stripChatMarkdown,
} from "../../lib/chatbot.server";
import { missionKnowledgeKo } from "../../lib/mission-config";
import { loadMissionConfig } from "../../lib/mission-config.server";
import type { PromoMeta } from "../../lib/promo-meta";

type Msg = { role: "user" | "assistant"; content: string };

const WINDOW_MS = 10 * 60 * 1000;
const WINDOW_MAX = 20;
const DAILY_MAX = 300; // daily usage cap (user turns) — cost guard
const HANDSHAKE_TIMEOUT_MS = 12_000;
const STREAM_TIMEOUT_MS = 25_000;
const FALLBACK_ERROR_REPLY =
  "지금 상담봇 연결이 원활하지 않아요. 042-672-0901로 전화 주시면 바로 도와드립니다. {{CALL}}";

async function rateLimited(ip: string): Promise<boolean> {
  try {
    const db = bindings().DB;
    if (!db) return false;
    const now = Date.now();
    const row = await db
      .prepare("SELECT window_start, count FROM chat_rate WHERE ip = ?")
      .bind(ip)
      .first<{ window_start: number; count: number }>();
    if (!row || now - row.window_start > WINDOW_MS) {
      await db
        .prepare(
          "INSERT INTO chat_rate (ip, window_start, count) VALUES (?, ?, 1) ON CONFLICT(ip) DO UPDATE SET window_start = ?, count = 1",
        )
        .bind(ip, now, now)
        .run();
      return false;
    }
    if (row.count >= WINDOW_MAX) return true;
    await db.prepare("UPDATE chat_rate SET count = count + 1 WHERE ip = ?").bind(ip).run();
    return false;
  } catch {
    return false;
  }
}

function kstDayPrefix(): string {
  const kst = new Date(Date.now() + 9 * 3600 * 1000);
  return kst.toISOString().slice(0, 10);
}

async function dailyCapped(): Promise<boolean> {
  try {
    const db = bindings().DB;
    if (!db) return false;
    const row = await db
      .prepare("SELECT COUNT(*) AS c FROM chat_logs WHERE role = 'user' AND created_at LIKE ?")
      .bind(kstDayPrefix() + "%")
      .first<{ c: number }>();
    return !!row && Number(row.c) >= DAILY_MAX;
  } catch {
    return false;
  }
}

async function loadPromoMeta(): Promise<Partial<PromoMeta> | null> {
  const storage = bindings().STORAGE;
  if (!storage) return null;
  try {
    const obj = await storage.get("promo-meta");
    if (!obj) return null;
    const parsed = JSON.parse(await obj.text()) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Partial<PromoMeta>) : null;
  } catch {
    return null;
  }
}

function topicOf(s: string): string {
  if (/(사고|보험|산재|파손|다쳤)/.test(s)) return "사고·보험";
  if (/(렌트|리스|바이크|기종|오토바이|전기|EV|내연|고고로|gogoro)/i.test(s)) return "렌트·리스";
  if (/(수익|미션|정산|콜비|얼마|150만|보상)/.test(s)) return "수익·미션";
  if (/(지원|등록|신청|시작|서류|면허)/.test(s)) return "지원 절차";
  if (/(가맹|입점|가게|사장|배달대행|바로고|꼬르륵)/.test(s)) return "가맹·입점";
  return "기타";
}

function isFlaggedReply(rawReply: string): number {
  return /042-672-0901/.test(rawReply) && /(문의해 주세요|전화 주세요|전화로 확인)/.test(rawReply)
    ? 1
    : 0;
}

// 개인정보 처리방침상 챗봇 대화 기록 보유기간은 90일.
// 별도 스케줄러 없이, 로그를 쓸 때 낮은 확률로 만료분을 정리한다.
const LOG_RETENTION_DAYS = 90;
async function purgeOldLogs(force = false) {
  if (!force && Math.random() > 0.02) return;
  try {
    const db = bindings().DB;
    if (!db) return;
    const cutoff = new Date(Date.now() + 9 * 3600 * 1000 - LOG_RETENTION_DAYS * 86400 * 1000)
      .toISOString()
      .replace("Z", "+09:00");
    await db.prepare("DELETE FROM chat_logs WHERE created_at < ?").bind(cutoff).run();
  } catch {
    // best-effort
  }
}

async function log(session: string, role: string, topic: string, flagged: number, content: string) {
  try {
    const db = bindings().DB;
    if (!db) return;
    await db
      .prepare(
        "INSERT INTO chat_logs (id, session, role, topic, flagged, content, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      )
      .bind(
        crypto.randomUUID(),
        session,
        role,
        topic,
        flagged,
        maskSensitiveForChat(content).slice(0, 800),
        new Date(Date.now() + 9 * 3600 * 1000).toISOString().replace("Z", "+09:00"),
      )
      .run();
  } catch {
    // logging is best-effort
  }
}

type UpstreamResult = {
  res: Response;
  model: string;
  controller: AbortController;
  handshakeTimer: ReturnType<typeof setTimeout>;
};

async function callAnthropicWithFallback(opts: {
  apiKey: string;
  models: string[];
  system: ChatSystemBlock[];
  messages: Msg[];
  stream: boolean;
}): Promise<UpstreamResult | null> {
  for (const model of opts.models) {
    const controller = new AbortController();
    const handshakeTimer = setTimeout(() => controller.abort(), HANDSHAKE_TIMEOUT_MS);
    try {
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": opts.apiKey,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model,
          max_tokens: MAX_TOKENS,
          ...buildAnthropicModelParams(model),
          system: opts.system,
          messages: opts.messages,
          stream: opts.stream,
        }),
        signal: controller.signal,
      });
      if (res.ok && (!opts.stream || res.body)) {
        return { res, model, controller, handshakeTimer };
      }
      clearTimeout(handshakeTimer);
      console.warn("chat upstream fallback", model, res.status);
    } catch (err) {
      clearTimeout(handshakeTimer);
      const name = err instanceof Error ? err.name : "error";
      console.warn("chat upstream fallback", model, name);
    }
  }
  return null;
}

export const Route = createFileRoute("/api/chat")({
  server: {
    handlers: {
      GET: async () => {
        const env = bindings() as unknown as { ANTHROPIC_API_KEY?: string };
        return Response.json({ enabled: Boolean(env.ANTHROPIC_API_KEY) });
      },
      POST: async ({ request }) => {
        const env = bindings() as unknown as { ANTHROPIC_API_KEY?: string };
        if (!env.ANTHROPIC_API_KEY) {
          return Response.json(
            { reply: "상담봇 준비 중입니다. 042-672-0901로 문의해 주세요." },
            { status: 503 },
          );
        }
        const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
        if (await rateLimited(ip)) {
          return Response.json({
            reply: "잠시 요청이 많아요. 몇 분 후 다시 시도하시거나 042-672-0901로 전화 주세요.",
          });
        }
        if (await dailyCapped()) {
          return Response.json({
            reply:
              "오늘 AI 상담이 몰려 잠시 쉬어갑니다. 042-672-0901(평일 10:30~18:00)로 전화 주시면 바로 도와드립니다. {{CALL}}",
          });
        }
        let body: { messages?: Msg[]; session?: string; page?: string; stream?: boolean };
        try {
          body = await request.json();
        } catch {
          return Response.json({ reply: "요청 형식이 올바르지 않습니다." }, { status: 400 });
        }
        const session =
          String(body.session ?? "")
            .replace(/[^a-z0-9]/gi, "")
            .slice(0, 24) || "anon";
        const pagePath = sanitizePagePath(body.page);
        const wantStream = body.stream === true;
        const raw = Array.isArray(body.messages) ? body.messages : [];
        const messages: Msg[] = raw
          .filter(
            (m) =>
              m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string",
          )
          .slice(-12)
          .map((m) => ({ role: m.role, content: m.content.slice(0, 1200) }));
        if (messages.length === 0 || messages[messages.length - 1].role !== "user") {
          return Response.json({
            reply: "무엇이 궁금하신가요? 미션, 수익, 렌트, 지원 절차 모두 물어보세요.",
          });
        }
        const userMsg = messages[messages.length - 1].content;
        const topic = topicOf(userMsg);
        await log(session, "user", topic, 0, userMsg);
        await purgeOldLogs();

        // 외부 AI 전송 직전에도 전체 대화의 개인정보(주민번호·전화번호·계좌번호·이메일)를 마스킹한다.
        const safeMessages: Msg[] = messages.map((m) => ({
          role: m.role,
          content: maskSensitiveForChat(m.content),
        }));

        // 미션 조건과 주간 배너 적용 기간(promo-meta)을 병렬 조회해 페이지·챗봇 정보를 일치시킨다.
        const [{ config: missionConfig }, promoMeta] = await Promise.all([
          loadMissionConfig(),
          loadPromoMeta(),
        ]);
        const systemBlocks = buildChatSystemBlocks({
          missionKnowledge: missionKnowledgeKo(missionConfig),
          promoMeta,
          pagePath,
        });
        const route = selectChatModelRoute({
          userMsg,
          historyLen: safeMessages.length,
          topic,
          pagePath,
        });

        const upstream = await callAnthropicWithFallback({
          apiKey: env.ANTHROPIC_API_KEY,
          models: route.models,
          system: systemBlocks,
          messages: safeMessages,
          stream: wantStream,
        });

        if (!upstream) {
          return Response.json({ reply: FALLBACK_ERROR_REPLY });
        }

        if (!wantStream) {
          try {
            const data = (await upstream.res.json()) as {
              content?: Array<{ type: string; text?: string }>;
            };
            const reply =
              (data.content ?? [])
                .filter((c) => c.type === "text" && c.text)
                .map((c) => c.text)
                .join("\n")
                .trim() || "죄송해요, 다시 한 번 여쭤봐 주시겠어요?";
            const clean = stripChatMarkdown(reply);
            await log(
              session,
              "assistant",
              topic,
              isFlaggedReply(reply),
              clean.replace(/\{\{(APPLY|CALL)\}\}/g, ""),
            );
            return Response.json(
              { reply: clean },
              {
                headers: {
                  "X-Chat-Model": upstream.model,
                  "X-Chat-Tier": route.tier,
                },
              },
            );
          } catch {
            return Response.json({ reply: FALLBACK_ERROR_REPLY });
          } finally {
            clearTimeout(upstream.handshakeTimer);
          }
        }

        // SSE 실시간 스트리밍 응답: 헤더 수신 완료 후 전체 스트림 상한 타이머로 교체한다.
        clearTimeout(upstream.handshakeTimer);
        const upstreamBody = upstream.res.body;
        if (!upstreamBody) {
          return Response.json({ reply: FALLBACK_ERROR_REPLY });
        }

        const encoder = new TextEncoder();
        const decoder = new TextDecoder();
        let streamTimer: ReturnType<typeof setTimeout> | null = null;
        let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;

        const stream = new ReadableStream<Uint8Array>({
          async start(controller) {
            streamTimer = setTimeout(() => upstream.controller.abort(), STREAM_TIMEOUT_MS);
            let fullRaw = "";
            let lineBuf = "";
            try {
              reader = upstreamBody.getReader();
              let sawStop = false;
              while (!sawStop) {
                const { done, value } = await reader.read();
                if (done) break;
                lineBuf += decoder.decode(value, { stream: true });
                const lines = lineBuf.split(/\r?\n/);
                lineBuf = lines.pop() ?? "";
                for (const line of lines) {
                  const ev = parseAnthropicSseLine(line);
                  if (!ev) continue;
                  if (ev.textDelta) {
                    fullRaw += ev.textDelta;
                    controller.enqueue(
                      encoder.encode(`data: ${JSON.stringify({ d: ev.textDelta })}\n\n`),
                    );
                  }
                  if (ev.stop) {
                    sawStop = true;
                    break;
                  }
                }
              }
              lineBuf += decoder.decode();
              if (lineBuf.trim()) {
                const tail = parseAnthropicSseLine(lineBuf);
                if (tail?.textDelta) {
                  fullRaw += tail.textDelta;
                  controller.enqueue(
                    encoder.encode(`data: ${JSON.stringify({ d: tail.textDelta })}\n\n`),
                  );
                }
              }
            } catch {
              // 스트림 도중 끊김·타임아웃: 이미 받은 텍스트가 있으면 살려서 마무리한다.
            } finally {
              if (streamTimer) {
                clearTimeout(streamTimer);
                streamTimer = null;
              }
            }

            const rawFinal = fullRaw.trim() || FALLBACK_ERROR_REPLY;
            const clean = stripChatMarkdown(rawFinal);
            await log(
              session,
              "assistant",
              topic,
              isFlaggedReply(rawFinal),
              clean.replace(/\{\{(APPLY|CALL)\}\}/g, ""),
            );
            try {
              controller.enqueue(
                encoder.encode(`data: ${JSON.stringify({ done: true, reply: clean })}\n\n`),
              );
              controller.close();
            } catch {
              // 클라이언트가 이미 연결을 닫은 경우 무시
            }
          },
          cancel() {
            if (streamTimer) {
              clearTimeout(streamTimer);
              streamTimer = null;
            }
            upstream.controller.abort();
            if (reader) {
              reader.cancel().catch(() => {});
            }
          },
        });

        return new Response(stream, {
          headers: {
            "Content-Type": "text/event-stream; charset=utf-8",
            "Cache-Control": "no-cache, no-transform",
            "X-Accel-Buffering": "no",
            "X-Chat-Model": upstream.model,
            "X-Chat-Tier": route.tier,
          },
        });
      },
    },
  },
});
