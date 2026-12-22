/* corepartners.kr — 한국어 AI 음성상담 MVP 클라이언트 모듈 (기본 OFF · Gemini Live 한국어 HD 네이티브 오디오 + 로컬 모의 겸용 · 3분 제한 · 원음 무저장) */
(function () {
  var panel = document.getElementById("cwPanel");
  var fab = document.getElementById("cwFab");
  var msgs = document.getElementById("cwMsgs");
  var textInput = document.getElementById("cwInput");
  var closeBtn = document.getElementById("cwClose");
  if (!panel || !fab || !msgs) return;

  var pageParams = new URLSearchParams(window.location.search);
  var currentBranch = pageParams.get("voiceBranch") || "hq";
  var selectedModel = pageParams.get("voiceModel") || "models/gemini-live-1";
  var selectedVoice = pageParams.get("voicePreset") || "Kore";
  var testNowParam = pageParams.get("voiceTestNow") || "";
  var docFixtureParam = pageParams.get("voiceDocFixture") || "";
  var trialKeyParam = pageParams.get("voiceTrialKey") || "";
  var testLimitSec = Number(pageParams.get("voiceTestLimitSec") || "0");

  var activeStream = null;
  var activeRecognition = null;
  var activeWs = null;
  var captureAudioCtx = null;
  var captureSourceNode = null;
  var captureProcessorNode = null;
  var playbackAudioCtx = null;
  var scheduledSources = [];
  var nextPlayTime = 0;

  var activeSessionId = null;
  var sessionStartedAt = 0;
  var countdownTimer = null;
  var remainingSec = 180;
  var currentStatus = null;
  var summaryBoxEl = null;
  var summaryPreEl = null;
  var guideCardEl = null;
  var copyFeedbackTimer = null;

  var liveUserBubble = null;
  var liveUserTranscript = "";
  var unsyncedUserTranscript = "";
  var liveBotBubble = null;
  var liveBotTranscript = "";

  // 원음·대화 전문 없이 상태만 노출하는 읽기 전용 진단 객체
  var diag = {
    featureEnabled: false,
    voiceOpen: false,
    windowState: null,
    providerMode: null,
    configuredModel: null,
    voiceName: selectedVoice,
    micActive: false,
    activeTrackStates: [],
    sessionActive: false,
    liveWsConnected: false,
    receivedAudioBytes: 0,
    turnCount: 0,
    lastLatencyMs: null,
    lastEndReason: null
  };
  window.__cpVoiceDiag = diag;

  function isLiveGeminiMode() {
    return Boolean(
      currentStatus &&
      currentStatus.providerMode === "gemini-live" &&
      currentStatus.liveEgressApproved === true
    );
  }

  function isPublicProductionMode() {
    return Boolean(currentStatus && currentStatus.publicMode === true);
  }

  function idleAskBtnLabel() {
    return isPublicProductionMode() ? "말로 물어보기" : "말로 물어보기 (렌트 문의 시범)";
  }

  // Gemini Live 한국어 음성 전사(outputAudioTranscription)가 119·112를 "일일구·일일이"로 표기하는 현상 보정
  function normalizeVoiceBotTranscriptKo(raw) {
    if (!raw) return "";
    return String(raw)
      .replace(/(?:119|일일구)(\s*(?:[,·ㆍ/]|및|와|과|나|이나|또는|\s)\s*)일일이/g, function (_m, sep) {
        return "119" + sep + "112";
      })
      .replace(/일일이(\s*(?:[,·ㆍ/]|및|와|과|나|이나|또는)\s*)(?:119|일일구)/g, function (_m, sep) {
        return "112" + sep + "119";
      })
      .replace(/일일구/g, "119")
      .replace(/일일이(?=(?:나|에|로)\s*(?:보험사|신고|연락|전화|접수|경찰)|\s*(?:신고|긴급|경찰))/g, "112")
      .replace(/공사이[\s-]*육칠이[\s-]*공구공일/g, "042-672-0901");
  }

  function buildHeaders() {
    var h = { "Content-Type": "application/json" };
    if (testNowParam) h["x-voice-test-now"] = testNowParam;
    if (docFixtureParam) h["x-voice-doc-fixture"] = docFixtureParam;
    if (trialKeyParam) h["x-voice-trial-key"] = trialKeyParam;
    return h;
  }

  function buildStatusUrl(branch) {
    var q = new URLSearchParams();
    q.set("branch", branch || "hq");
    if (testNowParam) q.set("testNow", testNowParam);
    return "/api/voice-consult?" + q.toString();
  }

  function appendBubble(role, text, extraNode) {
    var b = document.createElement("div");
    b.className = "cw-b " + (role === "me" ? "me" : "bot");
    b.textContent = text;
    if (extraNode) b.appendChild(extraNode);
    msgs.appendChild(b);
    msgs.scrollTop = msgs.scrollHeight;
    return b;
  }

  function createFallbackActions(kakaoUrl) {
    var wrap = document.createElement("div");
    wrap.className = "cw-acts";
    var toTextBtn = document.createElement("button");
    toTextBtn.type = "button";
    toTextBtn.className = "cw-apply";
    toTextBtn.textContent = "텍스트 입력으로 계속";
    toTextBtn.addEventListener("click", function () {
      if (textInput) textInput.focus();
    });

    var kakaoLink = document.createElement("a");
    kakaoLink.className = "cw-apply cw-now";
    kakaoLink.href = kakaoUrl || "https://pf.kakao.com/_lKDxnX/chat";
    kakaoLink.target = "_blank";
    kakaoLink.rel = "noopener";
    kakaoLink.textContent = "카카오톡 1:1 상담";

    var telLink = document.createElement("a");
    telLink.className = "cw-apply cw-callb";
    telLink.href = "tel:0426720901";
    telLink.textContent = "전화 042-672-0901";

    wrap.appendChild(toTextBtn);
    wrap.appendChild(kakaoLink);
    wrap.appendChild(telLink);
    return wrap;
  }

  function syncMicDiag() {
    if (!activeStream) {
      diag.micActive = false;
      diag.activeTrackStates = [];
      return;
    }
    var tracks = activeStream.getTracks ? activeStream.getTracks() : [];
    diag.activeTrackStates = tracks.map(function (t) { return t.readyState; });
    diag.micActive = tracks.some(function (t) { return t.readyState === "live"; });
  }

  function clearPlaybackQueue() {
    for (var i = 0; i < scheduledSources.length; i++) {
      try { scheduledSources[i].stop(); } catch (e) {}
    }
    scheduledSources = [];
    nextPlayTime = 0;
  }

  function stopHardwareAndConnections() {
    if (countdownTimer) {
      clearInterval(countdownTimer);
      countdownTimer = null;
    }
    if (activeRecognition) {
      try { activeRecognition.onend = null; activeRecognition.stop(); } catch (e) {}
      activeRecognition = null;
    }
    if (captureProcessorNode) {
      try { captureProcessorNode.disconnect(); } catch (e) {}
      captureProcessorNode = null;
    }
    if (captureSourceNode) {
      try { captureSourceNode.disconnect(); } catch (e) {}
      captureSourceNode = null;
    }
    if (captureAudioCtx) {
      try { captureAudioCtx.close(); } catch (e) {}
      captureAudioCtx = null;
    }
    clearPlaybackQueue();
    if (playbackAudioCtx) {
      try { playbackAudioCtx.close(); } catch (e) {}
      playbackAudioCtx = null;
    }
    if (activeWs) {
      try { activeWs.close(1000, "client_end"); } catch (e) {}
      activeWs = null;
    }
    if (typeof window.speechSynthesis !== "undefined") {
      try { window.speechSynthesis.cancel(); } catch (e) {}
    }
    if (activeStream) {
      try {
        var tracks = activeStream.getTracks ? activeStream.getTracks() : [];
        for (var i = 0; i < tracks.length; i++) {
          tracks[i].stop();
        }
        diag.activeTrackStates = tracks.map(function (t) { return t.readyState; });
      } catch (e) {}
      activeStream = null;
    }
    liveUserBubble = null;
    liveUserTranscript = "";
    unsyncedUserTranscript = "";
    liveBotBubble = null;
    liveBotTranscript = "";
    diag.liveWsConnected = false;
    diag.micActive = false;
    diag.sessionActive = false;
  }

  // 로컬 모의 모드(mock)에서만 브라우저 내장 TTS를 사용하고, Gemini Live 모드에서는 절대 호출하지 않음
  function speakKoreanMockOnly(text) {
    if (isLiveGeminiMode()) return;
    if (typeof window.speechSynthesis === "undefined" || typeof window.SpeechSynthesisUtterance === "undefined") return;
    try {
      window.speechSynthesis.cancel();
      var u = new SpeechSynthesisUtterance(text);
      u.lang = "ko-KR";
      u.rate = 1.04;
      window.speechSynthesis.speak(u);
    } catch (e) {}
  }

  function arrayBufferToBase64(buf) {
    var bytes = new Uint8Array(buf);
    var bin = "";
    for (var i = 0; i < bytes.length; i++) {
      bin += String.fromCharCode(bytes[i]);
    }
    return btoa(bin);
  }

  function ensurePlaybackContext() {
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (!playbackAudioCtx) {
      playbackAudioCtx = new AC({ sampleRate: 24000 });
    }
    if (playbackAudioCtx.state === "suspended") {
      playbackAudioCtx.resume().catch(function () {});
    }
    return playbackAudioCtx;
  }

  function enqueuePcm24kBase64(b64Data) {
    var ctx = ensurePlaybackContext();
    if (!ctx || !b64Data) return;
    var bin = atob(b64Data);
    var byteLen = bin.length - (bin.length % 2);
    if (byteLen <= 0) return;
    diag.receivedAudioBytes += byteLen;

    var bytes = new Uint8Array(byteLen);
    for (var i = 0; i < byteLen; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    var dv = new DataView(bytes.buffer);
    var sampleCount = byteLen / 2;
    var floatSamples = new Float32Array(sampleCount);
    for (var s = 0; s < sampleCount; s++) {
      floatSamples[s] = dv.getInt16(s * 2, true) / 32768;
    }

    var audioBuf = ctx.createBuffer(1, sampleCount, 24000);
    audioBuf.getChannelData(0).set(floatSamples);

    var src = ctx.createBufferSource();
    src.buffer = audioBuf;
    src.connect(ctx.destination);

    var startAt = Math.max(ctx.currentTime + 0.02, nextPlayTime);
    src.start(startAt);
    nextPlayTime = startAt + audioBuf.duration;
    scheduledSources.push(src);
    src.onended = function () {
      var idx = scheduledSources.indexOf(src);
      if (idx !== -1) scheduledSources.splice(idx, 1);
    };
  }

  function startMicPcmStreamingToWs(stream, ws) {
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC || !stream) return;
    var ctx = new AC();
    captureAudioCtx = ctx;
    if (ctx.state === "suspended") {
      ctx.resume().catch(function () {});
    }
    var source = ctx.createMediaStreamSource(stream);
    captureSourceNode = source;

    var sendPcmBuffer = function (arrayBuf) {
      if (!activeSessionId || !ws || ws.readyState !== 1) return;
      var b64 = arrayBufferToBase64(arrayBuf);
      ws.send(
        JSON.stringify({
          realtimeInput: {
            audio: {
              mimeType: "audio/pcm;rate=16000",
              data: b64
            }
          }
        })
      );
    };

    if (ctx.audioWorklet && typeof ctx.audioWorklet.addModule === "function") {
      ctx.audioWorklet
        .addModule("/assets/voice-pcm-worklet.js?v=20261221v2")
        .then(function () {
          if (!activeSessionId || !captureAudioCtx) return;
          var workletNode = new AudioWorkletNode(ctx, "voice-pcm-capture");
          captureProcessorNode = workletNode;
          workletNode.port.onmessage = function (ev) {
            if (ev && ev.data) sendPcmBuffer(ev.data);
          };
          source.connect(workletNode);
        })
        .catch(function () {
          attachScriptProcessorFallback(ctx, source, sendPcmBuffer);
        });
    } else {
      attachScriptProcessorFallback(ctx, source, sendPcmBuffer);
    }
  }

  function attachScriptProcessorFallback(ctx, source, sendPcmBuffer) {
    if (!ctx.createScriptProcessor) return;
    var proc = ctx.createScriptProcessor(2048, 1, 1);
    captureProcessorNode = proc;
    var ratio = ctx.sampleRate / 16000;
    var phase = 0;
    var acc = 0;
    var count = 0;
    var out = new Int16Array(1600);
    var outIdx = 0;
    proc.onaudioprocess = function (ev) {
      var ch = ev.inputBuffer.getChannelData(0);
      for (var i = 0; i < ch.length; i++) {
        acc += ch[i];
        count += 1;
        phase += 1;
        if (phase >= ratio) {
          phase -= ratio;
          var avg = count > 0 ? acc / count : ch[i];
          acc = 0;
          count = 0;
          var cl = Math.max(-1, Math.min(1, avg));
          out[outIdx++] = cl < 0 ? cl * 0x8000 : cl * 0x7fff;
          if (outIdx >= 1600) {
            var copy = out.slice(0);
            sendPcmBuffer(copy.buffer);
            outIdx = 0;
          }
        }
      }
    };
    var muteGain = ctx.createGain();
    muteGain.gain.value = 0;
    source.connect(proc);
    proc.connect(muteGain);
    muteGain.connect(ctx.destination);
  }

  function syncLiveSummaryFromUtterance(text) {
    var clean = String(text || "").trim();
    if (!clean || !activeSessionId) return;
    fetch("/api/voice-consult", {
      method: "POST",
      headers: buildHeaders(),
      body: JSON.stringify({
        action: "sync_summary",
        branch: currentBranch,
        sessionId: activeSessionId,
        utterance: clean
      })
    })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) {
        if (j && j.ok && j.summaryText) {
          diag.turnCount = j.turnCount || diag.turnCount + 1;
          renderOrUpdateSummaryCard(j.summaryText, j.kakaoUrl);
        }
      })
      .catch(function () {});
  }

  var QUICK_VOICE_TOPICS = [
    {
      label: "단기 vs 장기 쉬운 비교",
      utterance: "단기 렌트랑 장기 리스 차이가 뭐예요? 초보한테 뭐가 좋아요?",
      previewKo:
        "쉽게 비교해 드릴게요!\n· 단기 렌트: 하루나 한 달처럼 가볍게 체험하거나 잠깐 일할 때 부담 없이 시작하기 좋아요.\n· 장기 렌트·리스: 전업으로 꾸준히 달리실 때 월 부담을 줄이고 한 대를 내 차처럼 안정적으로 쓰기 좋습니다.\n\n🎙️ 아래 '말로 물어보기'를 누르시면 음성으로도 이어서 편하게 상담하실 수 있어요!"
    },
    {
      label: "전기(고고로) vs PCX·NMAX",
      utterance: "고고로 전기 오토바이랑 혼다 PCX, 야마하 NMAX 비교해 주세요",
      previewKo:
        "운행 스타일에 따라 고르시면 쉬워요!\n· 고고로(전기): 기름값 걱정 없이 스테이션에서 배터리를 1분 만에 교체해 바로 달리고 조용해요.\n· 혼다 PCX(내연): 연비가 좋고 승차감이 편해 배달 기사님들이 가장 많이 타는 대표 모델이에요.\n· 야마하 NMAX(내연): 브레이크 미끄러짐을 막아주는 ABS가 기본이라 빗길·언덕길 제동이 든든합니다.\n\n🎙️ 아래 '말로 물어보기'를 누르시면 음성으로도 자세히 추천해 드릴게요!"
    },
    {
      label: "방문 준비물·센터 위치",
      utterance: "방문할 때 준비물이랑 대전 센터 위치 알려주세요",
      previewKo:
        "방문 준비와 위치 안내예요!\n· 준비물: 본인 운전면허증(원동기 또는 2종 소형·보통 면허 확인용)만 챙겨 오시면 순서대로 쉽게 안내해 드려요.\n· 코아바이크 자양센터: 대전 동구 백룡로22번길 3 (동구·중구 추천)\n· 진바이크 용전센터: 대전 동구 홍도로 68 (용전동·서구·유성구 추천)\n\n🎙️ 방문 전 카카오톡에 상담 요약을 남겨두시면 대기 없이 빠르게 안내받으실 수 있어요!"
    },
    {
      label: "상담원 통화 가능 업무",
      utterance: "상담원이랑 통화해서 해결하는 일과 AI 음성 안내 차이를 알려주세요",
      previewKo:
        "두 가지를 쉽게 구분해 드릴게요!\n· 🟢 AI 음성 즉시 답변: 단기·장기 비교, 고고로·PCX·NMAX 추천, 센터 위치·준비물, 야간 사고·고장 초동 대처\n· 📞 상담원 통화(042-672-0901) · 카톡 해결: 개인 연령·보험별 확정 요금·보증금, 실시간 출고 재고·예약 확정, 정비 수리 견적·사고 과실 협의·대차 배정\n\n💡 상담원 확인이 필요한 일은 요약 복사 후 카카오톡에 남겨두시면 다음 영업 시작 시 가장 먼저 연락드려요!"
    }
  ];

  function renderOrUpdateGuideCard(data) {
    if (!msgs) return;
    var isVoiceOpen = Boolean(data && data.schedule && data.schedule.voiceOpen);
    if (!isVoiceOpen) {
      if (guideCardEl) guideCardEl.style.display = "none";
      return;
    }
    var nextLabel = (data && data.schedule && data.schedule.nextOpenLabelKo) || "다음 영업일 영업 시작 시";
    if (!guideCardEl) {
      guideCardEl = document.createElement("div");
      guideCardEl.className = "cw-vguide";
      guideCardEl.id = "cwVoiceGuideCard";

      var aiSec = document.createElement("div");
      aiSec.className = "cw-vguide-sec ai";
      aiSec.innerHTML =
        "<b>🟢 AI 음성으로 지금 바로 쉽게 답변해 드려요</b>" +
        "<p>단기·장기(리스) 쉬운 비교 · 전기(고고로) vs 내연(PCX·NMAX) 추천 · 자양/용전 센터 위치·준비물 · 야간 사고/고장 초동 대처</p>";

      var humanSec = document.createElement("div");
      humanSec.className = "cw-vguide-sec human";
      var humanTitle = document.createElement("b");
      humanTitle.id = "cwVoiceHumanTitle";
      var humanDesc = document.createElement("p");
      humanDesc.textContent =
        "연령·보험별 확정 요금·보증금 · 실시간 출고 재고/예약 확정 · 정비 견적/사고 과실·대차 배정 (요약 복사 후 카톡 남기시면 영업 시작 시 우선 해결)";
      humanSec.appendChild(humanTitle);
      humanSec.appendChild(humanDesc);

      var qWrap = document.createElement("div");
      qWrap.className = "cw-vqchips";
      qWrap.id = "cwVoiceQuickTopics";
      QUICK_VOICE_TOPICS.forEach(function (item) {
        var btn = document.createElement("button");
        btn.type = "button";
        btn.textContent = item.label;
        btn.addEventListener("click", function () {
          if (activeSessionId) {
            sendVoiceUtterance(item.utterance);
          } else {
            appendBubble("me", item.label);
            appendBubble("bot", item.previewKo);
          }
        });
        qWrap.appendChild(btn);
      });

      var chat24Note = document.createElement("div");
      chat24Note.style.cssText = "font-size:11px;color:#0369a1;font-weight:700;padding-top:2px";
      chat24Note.textContent = "💬 아래 채팅 입력창·질문 칩 AI 질문답변(수익·미션·렌트·서류·꿀팁)은 업무시간 외 24시간 언제든 정상 이용 가능합니다.";

      guideCardEl.appendChild(aiSec);
      guideCardEl.appendChild(humanSec);
      guideCardEl.appendChild(qWrap);
      guideCardEl.appendChild(chat24Note);
      msgs.insertBefore(guideCardEl, msgs.firstChild);
    }
    guideCardEl.style.display = "flex";
    var hTitle = guideCardEl.querySelector("#cwVoiceHumanTitle");
    if (hTitle) {
      hTitle.textContent = "📞 상담원 통화(042-672-0901) · 카톡 해결 (" + nextLabel + "~)";
    }
  }

  function formatMmSs(sec) {
    var s = Math.max(0, Math.floor(sec));
    var m = Math.floor(s / 60);
    var r = s % 60;
    return (m < 10 ? "0" : "") + m + ":" + (r < 10 ? "0" : "") + r;
  }

  function renderOrUpdateSummaryCard(summaryText, kakaoUrl) {
    if (!summaryText) return;
    if (!summaryBoxEl) {
      summaryBoxEl = document.createElement("div");
      summaryBoxEl.className = "cw-vsummary";
      summaryBoxEl.id = "cwVoiceSummaryCard";

      summaryPreEl = document.createElement("pre");
      summaryPreEl.id = "cwVoiceSummaryText";
      summaryBoxEl.appendChild(summaryPreEl);

      var acts = document.createElement("div");
      acts.className = "cw-vsum-acts";

      var copyBtn = document.createElement("button");
      copyBtn.type = "button";
      copyBtn.className = "cw-vcopy";
      copyBtn.id = "cwVoiceCopyBtn";
      copyBtn.textContent = "상담 요약 복사";
      copyBtn.addEventListener("click", function () {
        var txt = summaryPreEl ? summaryPreEl.textContent : "";
        var doneCopy = function () {
          copyBtn.textContent = "복사 완료! 카톡에 붙여넣기";
          if (copyFeedbackTimer) clearTimeout(copyFeedbackTimer);
          copyFeedbackTimer = setTimeout(function () {
            copyBtn.textContent = "상담 요약 복사";
          }, 2800);
        };
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(txt).then(doneCopy).catch(function () {
            fallbackCopy(txt);
            doneCopy();
          });
        } else {
          fallbackCopy(txt);
          doneCopy();
        }
      });

      var kakaoBtn = document.createElement("a");
      kakaoBtn.className = "cw-vkakao";
      kakaoBtn.id = "cwVoiceKakaoBtn";
      kakaoBtn.href = kakaoUrl || "https://pf.kakao.com/_lKDxnX/chat";
      kakaoBtn.target = "_blank";
      kakaoBtn.rel = "noopener";
      kakaoBtn.textContent = "카카오톡 1:1 상담 열기";
      kakaoBtn.addEventListener("click", function () {
        if (activeSessionId) {
          endVoiceSession("kakao_handoff", "카카오톡 상담으로 이동하여 음성 세션을 안전하게 종료했습니다.");
        }
      });

      acts.appendChild(copyBtn);
      acts.appendChild(kakaoBtn);
      summaryBoxEl.appendChild(acts);
    }
    summaryPreEl.textContent = summaryText;
    msgs.appendChild(summaryBoxEl);
    msgs.scrollTop = msgs.scrollHeight;
  }

  function fallbackCopy(text) {
    var ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand("copy"); } catch (e) {}
    ta.remove();
  }

  // UI Elements inside #cwPanel
  var vbar = null;
  var miniTextEl = null;
  var miniBadgeEl = null;
  var settingsDrawerEl = null;
  var settingsToggleEl = null;
  var statusEl = null;
  var followUpEl = null;
  var prioRowEl = null;
  var askBtnEl = null;
  var sessBoxEl = null;
  var timerEl = null;
  var utterInputEl = null;
  var dotEl = null;
  var modelSelEl = null;
  var presetSelEl = null;

  function shortModelLabel(mod) {
    return mod === "models/gemini-4-live" ? "Gemini 4" : "Live 1";
  }

  function syncMiniBadge() {
    if (!miniBadgeEl) return;
    miniBadgeEl.textContent = shortModelLabel(selectedModel) + " · " + selectedVoice;
  }

  function setSettingsDrawerOpen(isOpen) {
    if (!settingsDrawerEl || !settingsToggleEl) return;
    if (isOpen) {
      settingsDrawerEl.classList.add("open");
      settingsToggleEl.classList.add("open");
      settingsToggleEl.setAttribute("aria-expanded", "true");
    } else {
      settingsDrawerEl.classList.remove("open");
      settingsToggleEl.classList.remove("open");
      settingsToggleEl.setAttribute("aria-expanded", "false");
    }
  }

  function endVoiceSession(outcome, noticeMessage, showFallbackButtons) {
    var sid = activeSessionId;
    var elapsed = sessionStartedAt ? Math.max(0, Date.now() - sessionStartedAt) : 0;
    activeSessionId = null;
    sessionStartedAt = 0;
    diag.lastEndReason = outcome;

    stopHardwareAndConnections();

    if (sessBoxEl) sessBoxEl.classList.remove("active");
    if (dotEl) dotEl.classList.remove("live");
    if (modelSelEl) modelSelEl.disabled = false;
    if (presetSelEl) presetSelEl.disabled = false;
    if (askBtnEl && currentStatus && currentStatus.schedule && currentStatus.schedule.voiceOpen) {
      askBtnEl.disabled = false;
      askBtnEl.textContent = idleAskBtnLabel();
    }

    if (sid) {
      fetch("/api/voice-consult", {
        method: "POST",
        headers: buildHeaders(),
        body: JSON.stringify({ action: "end", sessionId: sid, durationMs: elapsed, outcome: outcome })
      }).catch(function () {});
    }

    if (noticeMessage) {
      appendBubble(
        "bot",
        noticeMessage,
        showFallbackButtons ? createFallbackActions(currentStatus && currentStatus.channels && currentStatus.channels.kakaoUrl) : null
      );
    }
  }

  function sendVoiceUtterance(utteranceText) {
    var clean = String(utteranceText || "").trim();
    if (!clean || !activeSessionId) return;
    if (utterInputEl) utterInputEl.value = "";

    // Gemini Live 실시간 WebSocket이 열려 있을 때는 직접 Live 모델로 전달해 한국어 HD 네이티브 음성으로 답변받음
    if (isLiveGeminiMode() && activeWs && activeWs.readyState === 1) {
      clearPlaybackQueue();
      liveBotBubble = null;
      liveBotTranscript = "";
      appendBubble("me", "🎙️ " + clean);
      syncLiveSummaryFromUtterance(clean);
      activeWs.send(
        JSON.stringify({
          clientContent: {
            turns: [{ role: "user", parts: [{ text: clean }] }],
            turnComplete: true
          }
        })
      );
      return;
    }

    appendBubble("me", "🎙️ " + clean);
    var t0 = performance.now();
    fetch("/api/voice-consult", {
      method: "POST",
      headers: buildHeaders(),
      body: JSON.stringify({
        action: "turn",
        branch: currentBranch,
        sessionId: activeSessionId,
        utterance: clean
      })
    })
      .then(function (r) {
        return r.json().then(function (j) { return { status: r.status, ok: r.ok, body: j }; });
      })
      .then(function (res) {
        diag.lastLatencyMs = Math.round(performance.now() - t0);
        if (!res.ok || !res.body || !res.body.ok) {
          var code = (res.body && res.body.code) || "turn_error";
          var msg = (res.body && res.body.message) || "음성 상담 연결이 중단되었습니다. 텍스트 또는 카카오톡 상담을 이용해 주세요.";
          endVoiceSession(code === "session_time_limit" ? "time_limit" : "error_fallback", msg, true);
          return;
        }
        diag.turnCount = res.body.turnCount || diag.turnCount + 1;
        appendBubble("bot", res.body.replyKo);
        speakKoreanMockOnly(res.body.replyKo);
        renderOrUpdateSummaryCard(res.body.summaryText, res.body.kakaoUrl);
        if (res.body.hasApprovedDocs === false) {
          endVoiceSession(
            "kakao_handoff",
            "확인된 유효 안내 자료가 없어 마이크와 음성 연결을 안전하게 종료했습니다. 카카오톡 1:1 상담 또는 텍스트 상담을 이용해 주세요.",
            true
          );
        }
      })
      .catch(function () {
        endVoiceSession(
          "error_fallback",
          "네트워크 연결이 끊어져 마이크와 음성 상담을 안전하게 종료했습니다. 텍스트 상담 또는 카카오톡을 이용해 주세요.",
          true
        );
      });
  }

  function startBrowserSpeechRecognitionMockOnly() {
    if (isLiveGeminiMode()) return;
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return;
    try {
      var rec = new SR();
      rec.lang = "ko-KR";
      rec.continuous = true;
      rec.interimResults = false;
      rec.onresult = function (ev) {
        var last = ev.results[ev.results.length - 1];
        if (last && last.isFinal && last[0] && last[0].transcript) {
          sendVoiceUtterance(last[0].transcript);
        }
      };
      rec.onerror = function () {};
      rec.start();
      activeRecognition = rec;
    } catch (e) {}
  }

  function handleGeminiWsPayload(rawText, ws) {
    var msg;
    try {
      msg = JSON.parse(rawText);
    } catch (e) {
      return;
    }

    if (msg.setupComplete !== undefined) {
      diag.liveWsConnected = true;
      startMicPcmStreamingToWs(activeStream, ws);
      var nextOpenTxt = (currentStatus && currentStatus.schedule && currentStatus.schedule.nextOpenLabelKo) || "다음 영업일 영업 시작 시";
      // 첫 인사를 Gemini Live 한국어 HD 네이티브 음성으로 즉시 발화 요청 (렌트 선질문 금지 + 열린 인사말 끝맺음)
      ws.send(
        JSON.stringify({
          clientContent: {
            turns: [
              {
                role: "user",
                parts: [
                  {
                    text:
                      "현재 근무시간 외 음성 상담 연결이 시작되었습니다. 다음 담당자 상담은 " +
                      nextOpenTxt +
                      "부터입니다. 첫 인사에서는 절대 렌트 지역이나 단기·장기 여부를 먼저 묻지 마세요. 다음 문장 흐름 그대로 자연스러운 한국어 구어체로 인사해 주세요: '안녕하세요, 코아파트너스 AI 음성 상담입니다. 지금 남겨주시면 " +
                      nextOpenTxt +
                      "에 담당자가 우선 안내해 드리고, 긴급 사고나 고장 시엔 119·112나 보험사로 먼저 안전을 확보해 주세요. 궁금하신점을 말씀해주세요!'"
                  }
                ]
              }
            ],
            turnComplete: true
          }
        })
      );
      return;
    }

    var sc = msg.serverContent;
    if (!sc) return;

    if (sc.interrupted) {
      clearPlaybackQueue();
      liveBotBubble = null;
      liveBotTranscript = "";
    }

    if (sc.inputTranscription && typeof sc.inputTranscription.text === "string" && sc.inputTranscription.text) {
      liveUserTranscript += sc.inputTranscription.text;
      unsyncedUserTranscript += sc.inputTranscription.text;
      if (!liveUserBubble) {
        liveUserBubble = appendBubble("me", "🎙️ " + liveUserTranscript.trim());
      } else {
        liveUserBubble.textContent = "🎙️ " + liveUserTranscript.trim();
        msgs.scrollTop = msgs.scrollHeight;
      }
    }

    if (sc.outputTranscription && typeof sc.outputTranscription.text === "string" && sc.outputTranscription.text) {
      if (unsyncedUserTranscript.trim()) {
        syncLiveSummaryFromUtterance(unsyncedUserTranscript);
        unsyncedUserTranscript = "";
        liveUserBubble = null;
        liveUserTranscript = "";
      }
      liveBotTranscript += sc.outputTranscription.text;
      var normalizedBotText = normalizeVoiceBotTranscriptKo(liveBotTranscript).trim();
      if (!liveBotBubble) {
        liveBotBubble = appendBubble("bot", normalizedBotText);
      } else {
        liveBotBubble.textContent = normalizedBotText;
        msgs.scrollTop = msgs.scrollHeight;
      }
    }

    if (sc.modelTurn && Array.isArray(sc.modelTurn.parts)) {
      for (var i = 0; i < sc.modelTurn.parts.length; i++) {
        var part = sc.modelTurn.parts[i];
        if (part && part.inlineData && part.inlineData.data) {
          enqueuePcm24kBase64(part.inlineData.data);
        }
      }
    }

    if (sc.turnComplete) {
      if (unsyncedUserTranscript.trim()) {
        syncLiveSummaryFromUtterance(unsyncedUserTranscript);
        unsyncedUserTranscript = "";
      }
      liveUserBubble = null;
      liveUserTranscript = "";
      liveBotBubble = null;
      liveBotTranscript = "";
    }
  }

  function connectGeminiLiveIfApproved(sid) {
    ensurePlaybackContext();
    var t0 = performance.now();
    return fetch("/api/voice-consult", {
      method: "POST",
      headers: buildHeaders(),
      body: JSON.stringify({
        action: "token",
        branch: currentBranch,
        sessionId: sid,
        modelName: selectedModel,
        voiceName: selectedVoice
      })
    })
      .then(function (r) {
        return r.json().then(function (j) {
          return { ok: r.ok, body: j, latencyMs: Math.round(performance.now() - t0) };
        });
      })
      .then(function (res) {
        diag.lastLatencyMs = res.latencyMs;
        if (!res.ok || !res.body || !res.body.ok || !res.body.wsUrl) {
          throw new Error((res.body && res.body.message) || "음성 모델 단기 토큰 발급 실패");
        }
        diag.configuredModel = res.body.model || selectedModel;
        diag.voiceName = res.body.voiceName || selectedVoice;

        var ws = new WebSocket(res.body.wsUrl);
        ws.binaryType = "arraybuffer";
        var wsDecoder = new TextDecoder("utf-8");
        activeWs = ws;
        ws.addEventListener("open", function () {
          ws.send(JSON.stringify({ setup: {} }));
        });
        ws.addEventListener("message", function (ev) {
          if (typeof ev.data === "string") {
            handleGeminiWsPayload(ev.data, ws);
          } else if (ev.data instanceof ArrayBuffer) {
            handleGeminiWsPayload(wsDecoder.decode(ev.data), ws);
          } else if (ev.data && typeof ev.data.text === "function") {
            ev.data.text().then(function (txt) { handleGeminiWsPayload(txt, ws); }).catch(function () {});
          }
        });
        ws.addEventListener("close", function (ev) {
          if (activeSessionId && ev.code !== 1000) {
            endVoiceSession(
              "error_fallback",
              "실시간 음성 연결이 종료되어 마이크를 닫았습니다(" + (ev.reason || "code " + ev.code) + "). 카카오톡 또는 텍스트 상담을 이용해 주세요.",
              true
            );
          }
        });
        ws.addEventListener("error", function () {
          if (activeSessionId) {
            endVoiceSession(
              "error_fallback",
              "실시간 음성 네트워크 오류가 발생해 마이크를 닫았습니다. 카카오톡 또는 텍스트 상담을 이용해 주세요.",
              true
            );
          }
        });
      });
  }

  function startVoiceConsultation() {
    if (activeSessionId) return;
    if (!currentStatus || !currentStatus.schedule || !currentStatus.schedule.voiceOpen) {
      appendBubble("bot", "현재 근무시간에는 전화(042-672-0901) 또는 카카오톡 상담을 우선 운영합니다.", createFallbackActions());
      return;
    }

    // 1. 누른 직후 AI 응대임을 먼저 고지
    var noticeBox = document.createElement("div");
    noticeBox.className = "cw-vnotice";
    noticeBox.textContent =
      "AI 음성 응대 안내: 사람이 아닌 코아파트너스 AI가 승인된 렌트 기본 기준만 안내합니다. 원음·대화 전문은 저장하지 않으며 최대 3분간 운영됩니다.";
    msgs.appendChild(noticeBox);
    msgs.scrollTop = msgs.scrollHeight;

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      diag.lastEndReason = "mic_unsupported";
      appendBubble(
        "bot",
        "현재 브라우저에서 마이크 기능을 지원하지 않습니다. 아래 텍스트 입력창 또는 카카오톡 상담을 이용해 주세요.",
        createFallbackActions()
      );
      return;
    }

    // 사용자 클릭 제스처 시점에 24kHz 오디오 출력 컨텍스트 활성화 + 대화창 시야 확보를 위해 설정 서랍 자동 접기
    setSettingsDrawerOpen(false);
    if (isLiveGeminiMode()) {
      ensurePlaybackContext();
    }

    askBtnEl.disabled = true;
    if (modelSelEl) modelSelEl.disabled = true;
    if (presetSelEl) presetSelEl.disabled = true;
    askBtnEl.textContent = "마이크 권한 확인 중...";

    // 2. 사용자가 버튼을 누른 뒤에만 마이크 요청
    navigator.mediaDevices
      .getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
      .then(function (stream) {
        activeStream = stream;
        syncMicDiag();

        var tracks = stream.getTracks ? stream.getTracks() : [];
        if (tracks[0]) {
          tracks[0].addEventListener("ended", function () {
            if (activeSessionId) {
              endVoiceSession("error_fallback", "마이크 입력이 중단되어 음성 상담을 종료했습니다. 텍스트 또는 카카오톡 상담을 이용해 주세요.", true);
            }
          });
        }

        var t0 = performance.now();
        return fetch("/api/voice-consult", {
          method: "POST",
          headers: buildHeaders(),
          body: JSON.stringify({
            action: "start",
            branch: currentBranch,
            voiceName: selectedVoice,
            docFixture: docFixtureParam || undefined
          })
        }).then(function (r) {
          return r.json().then(function (j) {
            return { status: r.status, ok: r.ok, body: j, latencyMs: Math.round(performance.now() - t0) };
          });
        });
      })
      .then(function (res) {
        if (!res) return;
        diag.lastLatencyMs = res.latencyMs;
        if (!res.ok || !res.body || !res.body.ok) {
          stopHardwareAndConnections();
          if (modelSelEl) modelSelEl.disabled = false;
          if (presetSelEl) presetSelEl.disabled = false;
          askBtnEl.disabled = !(currentStatus && currentStatus.schedule && currentStatus.schedule.voiceOpen);
          askBtnEl.textContent = idleAskBtnLabel();
          diag.lastEndReason = (res.body && res.body.code) || "start_rejected";
          appendBubble(
            "bot",
            (res.body && res.body.message) || "음성 상담을 시작할 수 없습니다. 텍스트 또는 카카오톡 상담을 이용해 주세요.",
            createFallbackActions(res.body && res.body.kakaoUrl)
          );
          return;
        }

        activeSessionId = res.body.sessionId;
        sessionStartedAt = Date.now();
        diag.sessionActive = true;
        diag.receivedAudioBytes = 0;
        diag.turnCount = 0;

        if (res.body.hasApprovedDocs === false) {
          appendBubble("bot", res.body.greetingKo);
          endVoiceSession(
            "kakao_handoff",
            "승인된 유효 안내 자료가 없어 마이크와 음성 연결을 안전하게 종료했습니다. 카카오톡 1:1 상담을 이용해 주세요.",
            true
          );
          return;
        }

        var maxSec = res.body.maxDurationSec || 180;
        if (testLimitSec > 0 && testLimitSec < maxSec && testNowParam) {
          maxSec = testLimitSec;
        }
        remainingSec = maxSec;
        if (timerEl) timerEl.textContent = "남은 시간 " + formatMmSs(remainingSec);
        if (sessBoxEl) sessBoxEl.classList.add("active");
        if (dotEl) dotEl.classList.add("live");
        askBtnEl.textContent = isLiveGeminiMode()
          ? "Gemini Live 한국어 HD 통화 중 (" + selectedVoice + ")"
          : "AI 음성 상담 진행 중 (최대 3분)";

        countdownTimer = setInterval(function () {
          remainingSec -= 1;
          if (timerEl) timerEl.textContent = "남은 시간 " + formatMmSs(remainingSec);
          if (remainingSec <= 0) {
            endVoiceSession(
              "time_limit",
              "음성 상담 최대 이용 시간(3분)이 되어 마이크와 연결을 안전하게 종료했습니다. 추가 문의는 요약 복사 후 카카오톡 상담 또는 텍스트 상담을 이용해 주세요.",
              true
            );
          }
        }, 1000);

        if (isLiveGeminiMode()) {
          connectGeminiLiveIfApproved(activeSessionId).catch(function (err) {
            endVoiceSession(
              "error_fallback",
              (err && err.message ? err.message : "음성 모델 연결 실패") + " — 마이크를 닫고 텍스트·카카오톡 상담으로 전환합니다.",
              true
            );
          });
        } else {
          appendBubble("bot", res.body.greetingKo);
          speakKoreanMockOnly(res.body.greetingKo);
          startBrowserSpeechRecognitionMockOnly();
        }
      })
      .catch(function (err) {
        stopHardwareAndConnections();
        if (modelSelEl) modelSelEl.disabled = false;
        if (presetSelEl) presetSelEl.disabled = false;
        if (askBtnEl && currentStatus && currentStatus.schedule && currentStatus.schedule.voiceOpen) {
          askBtnEl.disabled = false;
          askBtnEl.textContent = idleAskBtnLabel();
        }
        var isDenied = err && (err.name === "NotAllowedError" || err.name === "PermissionDeniedError" || err.name === "SecurityError");
        diag.lastEndReason = isDenied ? "mic_permission_denied" : "mic_or_network_error";
        appendBubble(
          "bot",
          isDenied
            ? "마이크 권한이 거부되어 음성 상담을 시작하지 않았습니다. 아래 텍스트 입력창이나 카카오톡 1:1 상담으로 바로 문의하실 수 있습니다."
            : "마이크 또는 네트워크 연결을 확인할 수 없어 음성 상담을 종료했습니다. 텍스트 상담 또는 카카오톡을 이용해 주세요.",
          createFallbackActions()
        );
      });
  }

  function applyScheduleToBar(data) {
    currentStatus = data;
    diag.featureEnabled = Boolean(data && data.featureEnabled);
    diag.providerMode = data && data.providerMode;
    diag.configuredModel = data && data.configuredModel;
    diag.voiceOpen = Boolean(data && data.schedule && data.schedule.voiceOpen);
    diag.windowState = data && data.schedule ? data.schedule.windowState : null;

    if (!vbar) return;
    var sch = data.schedule;
    statusEl.textContent = sch.reasonLabelKo;

    if (!sch.voiceOpen) {
      prioRowEl.style.display = "flex";
      if (followUpEl) followUpEl.style.display = "none";
      if (miniTextEl) miniTextEl.textContent = "근무시간 · AI 질문답변 상시 가능 (음성안내는 근무시간 외)";
      askBtnEl.disabled = true;
      askBtnEl.classList.add("is-closed");
      askBtnEl.textContent = "말로 물어보기 (출근 전·퇴근 후·휴일 운영)";
      if (activeSessionId) {
        endVoiceSession("user_stopped", "근무시간이 시작되어 전화·카카오톡 우선 상담으로 전환합니다.", true);
      }
    } else {
      prioRowEl.style.display = "none";
      var nextLabel = sch.nextOpenLabelKo || "다음 영업일 영업 시작 시";
      if (miniTextEl) {
        miniTextEl.textContent = "다음 상담: " + nextLabel + " · 긴급 119/보험사";
      }
      if (followUpEl) {
        followUpEl.textContent =
          "다음 담당자 상담: " +
          nextLabel +
          " · 요약 복사 후 카톡 접수 시 우선 안내 · 긴급 사고·고장은 119/112·보험사 긴급출동 우선";
        followUpEl.style.display = "block";
      }
      askBtnEl.disabled = Boolean(activeSessionId);
      askBtnEl.classList.remove("is-closed");
      askBtnEl.textContent = activeSessionId
        ? (isLiveGeminiMode() ? (isPublicProductionMode() ? "AI 음성 상담 통화 중" : "Gemini Live 한국어 HD 통화 중 (" + selectedVoice + ")") : "AI 음성 상담 진행 중 (최대 3분)")
        : idleAskBtnLabel();
    }
    renderOrUpdateGuideCard(data);
    syncMiniBadge();
  }

  function mountVoiceBar(initialData) {
    if (initialData && initialData.configuredModel && !pageParams.get("voiceModel")) {
      selectedModel = initialData.configuredModel;
      diag.configuredModel = selectedModel;
    }
    if (initialData && initialData.defaultVoice && !pageParams.get("voicePreset")) {
      selectedVoice = initialData.defaultVoice;
      diag.voiceName = selectedVoice;
    }

    vbar = document.createElement("div");
    vbar.className = "cw-vbar";
    vbar.id = "cwVoiceBar";

    // 1. 접이식 하단 설정 메뉴 서랍 (기본 닫힘 — 대화 영역 최대 확보)
    settingsDrawerEl = document.createElement("div");
    settingsDrawerEl.className = "cw-vdrawer";
    settingsDrawerEl.id = "cwVoiceSettingsDrawer";

    var drawerHead = document.createElement("div");
    drawerHead.className = "cw-vdrawer-head";
    var tag = document.createElement("span");
    tag.className = "cw-vtag";
    tag.textContent =
      initialData.publicMode === true
        ? "AI 음성상담 목소리·지점 설정"
        : initialData.providerMode === "gemini-live" && initialData.liveEgressApproved
          ? "Gemini Live 한국어 HD 음성 설정"
          : "AI 음성상담 설정 (로컬 모의)";
    var drawerCloseBtn = document.createElement("button");
    drawerCloseBtn.type = "button";
    drawerCloseBtn.className = "cw-vdrawer-close";
    drawerCloseBtn.textContent = "완료";
    drawerCloseBtn.addEventListener("click", function () {
      setSettingsDrawerOpen(false);
    });
    drawerHead.appendChild(tag);
    drawerHead.appendChild(drawerCloseBtn);

    var gridWrap = document.createElement("div");
    gridWrap.className = "cw-vgrid";

    modelSelEl = document.createElement("select");
    modelSelEl.className = "cw-vpreset cw-vfull";
    modelSelEl.id = "cwVoiceModel";
    modelSelEl.setAttribute("aria-label", "제미나이 라이브 모델 선택");
    [
      { v: "models/gemini-live-1", t: "Gemini Live 1 (빠른 응답 HD)" },
      { v: "models/gemini-4-live", t: "Gemini 4 Live (최신 플래그십 HD)" }
    ].forEach(function (o) {
      var opt = document.createElement("option");
      opt.value = o.v;
      opt.textContent = o.t;
      if (o.v === selectedModel) opt.selected = true;
      modelSelEl.appendChild(opt);
    });
    modelSelEl.addEventListener("change", function () {
      selectedModel = modelSelEl.value;
      diag.configuredModel = selectedModel;
      syncMiniBadge();
    });

    presetSelEl = document.createElement("select");
    presetSelEl.className = "cw-vpreset";
    presetSelEl.id = "cwVoicePreset";
    presetSelEl.setAttribute("aria-label", "제미나이 한국어 HD 목소리 선택");
    [
      { v: "Kore", t: "Kore (차분한 여성 HD)" },
      { v: "Zephyr", t: "Zephyr (밝은 여성 HD)" },
      { v: "Aoede", t: "Aoede (부드러운 여성 HD)" },
      { v: "Orus", t: "Orus (안정된 남성 HD)" },
      { v: "Puck", t: "Puck (또렷한 남성 HD)" }
    ].forEach(function (o) {
      var opt = document.createElement("option");
      opt.value = o.v;
      opt.textContent = o.t;
      if (o.v === selectedVoice) opt.selected = true;
      presetSelEl.appendChild(opt);
    });
    presetSelEl.addEventListener("change", function () {
      selectedVoice = presetSelEl.value;
      diag.voiceName = selectedVoice;
      syncMiniBadge();
    });

    var branchSel = document.createElement("select");
    branchSel.className = "cw-vbranch";
    branchSel.id = "cwVoiceBranch";
    branchSel.setAttribute("aria-label", "상담 지점 기준 선택");
    [
      { v: "hq", t: "대표상담" },
      { v: "jayang", t: "자양센터" },
      { v: "yongjeon", t: "용전센터" }
    ].forEach(function (o) {
      var opt = document.createElement("option");
      opt.value = o.v;
      opt.textContent = o.t;
      if (o.v === currentBranch) opt.selected = true;
      branchSel.appendChild(opt);
    });
    branchSel.addEventListener("change", function () {
      currentBranch = branchSel.value;
      fetch(buildStatusUrl(currentBranch), { headers: buildHeaders() })
        .then(function (r) { return r.json(); })
        .then(function (d) { if (d && d.featureEnabled) applyScheduleToBar(d); })
        .catch(function () {});
    });

    if (initialData.publicMode === true && !pageParams.get("voiceDebug")) {
      modelSelEl.style.display = "none";
    }
    gridWrap.appendChild(modelSelEl);
    gridWrap.appendChild(presetSelEl);
    gridWrap.appendChild(branchSel);

    statusEl = document.createElement("div");
    statusEl.className = "cw-vstatus";
    statusEl.id = "cwVoiceStatus";

    followUpEl = document.createElement("div");
    followUpEl.className = "cw-vfollowup";
    followUpEl.id = "cwVoiceFollowUp";
    followUpEl.style.display = "none";

    settingsDrawerEl.appendChild(drawerHead);
    settingsDrawerEl.appendChild(gridWrap);
    settingsDrawerEl.appendChild(statusEl);
    settingsDrawerEl.appendChild(followUpEl);

    // 2. 평상시 1줄 미니 상태 바 (익일 상담 시각 · 긴급 안내 · 현재 선택 모델/보이스)
    var miniRow = document.createElement("div");
    miniRow.className = "cw-vmini";
    var miniLeft = document.createElement("span");
    miniLeft.className = "cw-vmini-l";
    dotEl = document.createElement("span");
    dotEl.className = "vdot";
    miniTextEl = document.createElement("span");
    miniTextEl.id = "cwVoiceMiniStatus";
    miniLeft.appendChild(dotEl);
    miniLeft.appendChild(miniTextEl);

    miniBadgeEl = document.createElement("span");
    miniBadgeEl.className = "cw-vmini-badge";
    miniBadgeEl.id = "cwVoiceMiniBadge";

    miniRow.appendChild(miniLeft);
    miniRow.appendChild(miniBadgeEl);

    // 3. 근무시간 우선 연락 버튼
    prioRowEl = document.createElement("div");
    prioRowEl.className = "cw-vprio";
    prioRowEl.id = "cwVoicePriorityLinks";
    prioRowEl.innerHTML =
      '<a class="vp-tel" href="tel:0426720901">전화 우선 042-672-0901</a>' +
      '<a class="vp-kakao" href="https://pf.kakao.com/_lKDxnX/chat" target="_blank" rel="noopener">카카오톡 우선 상담</a>';

    // 4. 하단 메인 액션 바 ('말로 물어보기' + '⚙️ 설정' 하단 메뉴 버튼)
    var mainRow = document.createElement("div");
    mainRow.className = "cw-vmain";

    askBtnEl = document.createElement("button");
    askBtnEl.type = "button";
    askBtnEl.className = "cw-vbtn";
    askBtnEl.id = "cwVoiceAskBtn";
    askBtnEl.addEventListener("click", startVoiceConsultation);

    settingsToggleEl = document.createElement("button");
    settingsToggleEl.type = "button";
    settingsToggleEl.className = "cw-vgear";
    settingsToggleEl.id = "cwVoiceSettingsToggle";
    settingsToggleEl.setAttribute("aria-expanded", "false");
    settingsToggleEl.setAttribute("aria-controls", "cwVoiceSettingsDrawer");
    settingsToggleEl.textContent = "⚙ 설정";
    settingsToggleEl.addEventListener("click", function () {
      var isOpen = settingsDrawerEl.classList.contains("open");
      setSettingsDrawerOpen(!isOpen);
    });

    mainRow.appendChild(askBtnEl);
    mainRow.appendChild(settingsToggleEl);

    // 5. 통화 중 세션 컨트롤 (타이머 · 중지 · 보조 발화 입력)
    sessBoxEl = document.createElement("div");
    sessBoxEl.className = "cw-vsession";
    sessBoxEl.id = "cwVoiceSessionBox";

    var sessHead = document.createElement("div");
    sessHead.className = "cw-vsess-head";
    timerEl = document.createElement("span");
    timerEl.id = "cwVoiceTimer";
    timerEl.textContent = "남은 시간 03:00";

    var stopBtn = document.createElement("button");
    stopBtn.type = "button";
    stopBtn.className = "cw-vstop";
    stopBtn.id = "cwVoiceStopBtn";
    stopBtn.textContent = "음성 중지";
    stopBtn.addEventListener("click", function () {
      endVoiceSession("user_stopped", "음성 상담을 중지하고 마이크를 껐습니다. 아래 텍스트 입력이나 카카오톡 상담을 계속 이용하실 수 있습니다.", true);
    });
    sessHead.appendChild(timerEl);
    sessHead.appendChild(stopBtn);

    // 모바일에서도 항상 보이는 빠른 카카오톡 전송·요약 복사 바
    var sessActs = document.createElement("div");
    sessActs.className = "cw-vsess-acts";
    sessActs.id = "cwVoiceQuickActions";

    var quickCopyBtn = document.createElement("button");
    quickCopyBtn.type = "button";
    quickCopyBtn.className = "cw-vcopy";
    quickCopyBtn.id = "cwVoiceQuickCopyBtn";
    quickCopyBtn.textContent = "상담 요약 복사";
    quickCopyBtn.addEventListener("click", function () {
      var txt = (summaryPreEl && summaryPreEl.textContent) ? summaryPreEl.textContent : "";
      if (!txt) {
        var lines = [];
        var bubbles = msgs ? msgs.querySelectorAll(".cw-b") : [];
        var startIdx = Math.max(0, bubbles.length - 6);
        for (var i = startIdx; i < bubbles.length; i++) {
          var who = bubbles[i].classList.contains("me") ? "고객" : "AI";
          var content = (bubbles[i].textContent || "").trim();
          if (content) lines.push(who + ": " + content);
        }
        txt = lines.length
          ? "[코아파트너스 AI 상담 요약]\n" + lines.join("\n")
          : "[코아파트너스 AI 상담 문의]\n상담 내용을 입력해 주세요.";
      }
      var doneQuickCopy = function () {
        quickCopyBtn.textContent = "복사 완료!";
        setTimeout(function () {
          quickCopyBtn.textContent = "상담 요약 복사";
        }, 2500);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(txt).then(doneQuickCopy).catch(function () {
          fallbackCopy(txt);
          doneQuickCopy();
        });
      } else {
        fallbackCopy(txt);
        doneQuickCopy();
      }
    });

    var quickKakaoBtn = document.createElement("a");
    quickKakaoBtn.className = "cw-vkakao";
    quickKakaoBtn.id = "cwVoiceQuickKakaoBtn";
    quickKakaoBtn.href = (initialData && initialData.channels && initialData.channels.kakaoUrl) || "https://pf.kakao.com/_lKDxnX/chat";
    quickKakaoBtn.target = "_blank";
    quickKakaoBtn.rel = "noopener";
    quickKakaoBtn.textContent = "카카오톡 상담 열기";
    quickKakaoBtn.addEventListener("click", function () {
      if (activeSessionId) {
        endVoiceSession("kakao_handoff", "카카오톡 상담으로 이동하여 음성 세션을 안전하게 종료했습니다.");
      }
    });

    sessActs.appendChild(quickCopyBtn);
    sessActs.appendChild(quickKakaoBtn);

    var utterRow = document.createElement("div");
    utterRow.className = "cw-vutter";
    utterInputEl = document.createElement("input");
    utterInputEl.type = "text";
    utterInputEl.id = "cwVoiceUtterInput";
    utterInputEl.maxLength = 300;
    utterInputEl.placeholder = "보조 텍스트 입력 (선택)";
    var utterBtn = document.createElement("button");
    utterBtn.type = "button";
    utterBtn.id = "cwVoiceUtterSend";
    utterBtn.textContent = "발화 전달";
    utterBtn.addEventListener("click", function () {
      sendVoiceUtterance(utterInputEl.value);
    });
    utterInputEl.addEventListener("keydown", function (e) {
      if (e.key === "Enter") {
        e.preventDefault();
        sendVoiceUtterance(utterInputEl.value);
      }
    });
    utterRow.appendChild(utterInputEl);
    utterRow.appendChild(utterBtn);

    sessBoxEl.appendChild(sessHead);
    sessBoxEl.appendChild(sessActs);
    sessBoxEl.appendChild(utterRow);

    vbar.appendChild(settingsDrawerEl);
    vbar.appendChild(miniRow);
    vbar.appendChild(prioRowEl);
    vbar.appendChild(mainRow);
    vbar.appendChild(sessBoxEl);

    // 대화 텍스트 영역(#cwMsgs)을 최대로 확보하기 위해 음성 컨트롤·설정 바를 하단 입력창(.cw-in) 바로 위에 배치
    var inputRowEl = panel.querySelector(".cw-in");
    if (inputRowEl) {
      panel.insertBefore(vbar, inputRowEl);
    } else {
      panel.appendChild(vbar);
    }

    if (fab.style.display === "none" || !fab.style.display) {
      fab.style.display = "inline-flex";
    }

    if (closeBtn) {
      closeBtn.addEventListener("click", function () {
        if (activeSessionId) {
          endVoiceSession("user_stopped", "상담창을 닫아 마이크와 음성 연결을 종료했습니다.", false);
        }
      });
    }
    window.addEventListener("pagehide", function () {
      if (activeSessionId) endVoiceSession("user_stopped", "", false);
      else stopHardwareAndConnections();
    });

    applyScheduleToBar(initialData);
  }

  fetch(buildStatusUrl(currentBranch), { headers: buildHeaders() })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (data) {
      if (!data || data.featureEnabled !== true) return;
      mountVoiceBar(data);
    })
    .catch(function () {});
})();
