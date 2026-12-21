/* corepartners.kr — 한국어 AI 음성상담 MVP 클라이언트 모듈 (기본 OFF · 렌트 문의 전용 · 3분 제한 · 원음 무저장) */
(function () {
  var panel = document.getElementById("cwPanel");
  var fab = document.getElementById("cwFab");
  var msgs = document.getElementById("cwMsgs");
  var textInput = document.getElementById("cwInput");
  var closeBtn = document.getElementById("cwClose");
  if (!panel || !fab || !msgs) return;

  var pageParams = new URLSearchParams(window.location.search);
  var currentBranch = pageParams.get("voiceBranch") || "hq";
  var testNowParam = pageParams.get("voiceTestNow") || "";
  var docFixtureParam = pageParams.get("voiceDocFixture") || "";
  var trialKeyParam = pageParams.get("voiceTrialKey") || "";
  var testLimitSec = Number(pageParams.get("voiceTestLimitSec") || "0");

  var activeStream = null;
  var activeRecognition = null;
  var activeWs = null;
  var activeAudioCtx = null;
  var activeSessionId = null;
  var sessionStartedAt = 0;
  var countdownTimer = null;
  var remainingSec = 180;
  var currentStatus = null;
  var summaryBoxEl = null;
  var summaryPreEl = null;
  var copyFeedbackTimer = null;

  // 원음·대화 전문 없이 상태만 노출하는 읽기 전용 진단 객체
  var diag = {
    featureEnabled: false,
    voiceOpen: false,
    windowState: null,
    providerMode: null,
    configuredModel: null,
    micActive: false,
    activeTrackStates: [],
    sessionActive: false,
    turnCount: 0,
    lastLatencyMs: null,
    lastEndReason: null
  };
  window.__cpVoiceDiag = diag;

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

  function stopHardwareAndConnections() {
    if (countdownTimer) {
      clearInterval(countdownTimer);
      countdownTimer = null;
    }
    if (activeRecognition) {
      try { activeRecognition.onend = null; activeRecognition.stop(); } catch (e) {}
      activeRecognition = null;
    }
    if (activeWs) {
      try { activeWs.close(); } catch (e) {}
      activeWs = null;
    }
    if (activeAudioCtx) {
      try { activeAudioCtx.close(); } catch (e) {}
      activeAudioCtx = null;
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
    diag.micActive = false;
    diag.sessionActive = false;
  }

  function speakKorean(text) {
    if (typeof window.speechSynthesis === "undefined" || typeof window.SpeechSynthesisUtterance === "undefined") return;
    try {
      window.speechSynthesis.cancel();
      var u = new SpeechSynthesisUtterance(text);
      u.lang = "ko-KR";
      u.rate = 1.04;
      window.speechSynthesis.speak(u);
    } catch (e) {}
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
  var statusEl = null;
  var prioRowEl = null;
  var askBtnEl = null;
  var sessBoxEl = null;
  var timerEl = null;
  var utterInputEl = null;
  var dotEl = null;

  function endVoiceSession(outcome, noticeMessage, showFallbackButtons) {
    var sid = activeSessionId;
    var elapsed = sessionStartedAt ? Math.max(0, Date.now() - sessionStartedAt) : 0;
    activeSessionId = null;
    sessionStartedAt = 0;
    diag.lastEndReason = outcome;

    stopHardwareAndConnections();

    if (sessBoxEl) sessBoxEl.classList.remove("active");
    if (dotEl) dotEl.classList.remove("live");
    if (askBtnEl && currentStatus && currentStatus.schedule && currentStatus.schedule.voiceOpen) {
      askBtnEl.disabled = false;
      askBtnEl.textContent = "말로 물어보기 (렌트 문의 시범)";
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
    appendBubble("me", "🎙️ " + clean);
    if (utterInputEl) utterInputEl.value = "";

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
        speakKorean(res.body.replyKo);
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

  function startBrowserSpeechRecognition() {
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

  function connectGeminiLiveIfApproved(sid) {
    return fetch("/api/voice-consult", {
      method: "POST",
      headers: buildHeaders(),
      body: JSON.stringify({ action: "token", branch: currentBranch, sessionId: sid })
    })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, body: j }; }); })
      .then(function (res) {
        if (!res.ok || !res.body || !res.body.ok || !res.body.wsUrl) {
          throw new Error((res.body && res.body.message) || "음성 모델 단기 토큰 발급 실패");
        }
        var ws = new WebSocket(res.body.wsUrl);
        activeWs = ws;
        ws.addEventListener("open", function () {
          ws.send(JSON.stringify({
            setup: {
              model: res.body.model,
              generationConfig: { responseModalities: ["AUDIO"] }
            }
          }));
        });
        ws.addEventListener("close", function (ev) {
          if (activeSessionId && ev.code !== 1000) {
            endVoiceSession("error_fallback", "실시간 음성 연결이 종료되어 마이크를 닫았습니다. 카카오톡 또는 텍스트 상담을 이용해 주세요.", true);
          }
        });
        ws.addEventListener("error", function () {
          if (activeSessionId) {
            endVoiceSession("error_fallback", "실시간 음성 네트워크 오류가 발생해 마이크를 닫았습니다. 카카오톡 또는 텍스트 상담을 이용해 주세요.", true);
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

    askBtnEl.disabled = true;
    askBtnEl.textContent = "마이크 권한 확인 중...";

    // 2. 사용자가 버튼을 누른 뒤에만 마이크 요청
    navigator.mediaDevices
      .getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
      .then(function (stream) {
        activeStream = stream;
        syncMicDiag();

        // 마이크 트랙이 외부에서 끊기면 즉시 안전 종료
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
          askBtnEl.disabled = !(currentStatus && currentStatus.schedule && currentStatus.schedule.voiceOpen);
          askBtnEl.textContent = "말로 물어보기 (렌트 문의 시범)";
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
        diag.turnCount = 0;

        var maxSec = res.body.maxDurationSec || 180;
        if (testLimitSec > 0 && testLimitSec < maxSec && testNowParam) {
          maxSec = testLimitSec;
        }
        remainingSec = maxSec;
        if (timerEl) timerEl.textContent = "남은 시간 " + formatMmSs(remainingSec);
        if (sessBoxEl) sessBoxEl.classList.add("active");
        if (dotEl) dotEl.classList.add("live");
        askBtnEl.textContent = "AI 음성 상담 진행 중 (최대 3분)";

        appendBubble("bot", res.body.greetingKo);
        speakKorean(res.body.greetingKo);

        if (res.body.hasApprovedDocs === false) {
          endVoiceSession(
            "kakao_handoff",
            "승인된 유효 안내 자료가 없어 마이크와 음성 연결을 안전하게 종료했습니다. 카카오톡 1:1 상담을 이용해 주세요.",
            true
          );
          return;
        }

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

        if (currentStatus.providerMode === "gemini-live" && currentStatus.liveEgressApproved) {
          connectGeminiLiveIfApproved(activeSessionId).catch(function (err) {
            endVoiceSession(
              "error_fallback",
              (err && err.message ? err.message : "음성 모델 연결 실패") + " — 마이크를 닫고 텍스트·카카오톡 상담으로 전환합니다.",
              true
            );
          });
        } else {
          startBrowserSpeechRecognition();
        }
      })
      .catch(function (err) {
        stopHardwareAndConnections();
        if (askBtnEl && currentStatus && currentStatus.schedule && currentStatus.schedule.voiceOpen) {
          askBtnEl.disabled = false;
          askBtnEl.textContent = "말로 물어보기 (렌트 문의 시범)";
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
      // 근무시간: 전화·카카오톡을 최우선 표시하고 음성 버튼은 닫음
      prioRowEl.style.display = "flex";
      askBtnEl.disabled = true;
      askBtnEl.classList.add("is-closed");
      askBtnEl.textContent = "말로 물어보기 (출근 전·퇴근 후·휴일 운영)";
      if (activeSessionId) {
        endVoiceSession("user_stopped", "근무시간이 시작되어 전화·카카오톡 우선 상담으로 전환합니다.", true);
      }
    } else {
      prioRowEl.style.display = "none";
      askBtnEl.disabled = Boolean(activeSessionId);
      askBtnEl.classList.remove("is-closed");
      askBtnEl.textContent = activeSessionId ? "AI 음성 상담 진행 중 (최대 3분)" : "말로 물어보기 (렌트 문의 시범)";
    }
  }

  function mountVoiceBar(initialData) {
    vbar = document.createElement("div");
    vbar.className = "cw-vbar";
    vbar.id = "cwVoiceBar";

    var top = document.createElement("div");
    top.className = "cw-vtop";

    var tag = document.createElement("span");
    tag.className = "cw-vtag";
    dotEl = document.createElement("span");
    dotEl.className = "vdot";
    var tagTxt = document.createElement("span");
    tagTxt.textContent =
      initialData.providerMode === "gemini-live" && initialData.liveEgressApproved
        ? "AI 음성상담 시범 (렌트 전용)"
        : "AI 음성상담 시범 (로컬 모의 · 렌트 전용)";
    tag.appendChild(dotEl);
    tag.appendChild(tagTxt);

    var branchSel = document.createElement("select");
    branchSel.className = "cw-vbranch";
    branchSel.id = "cwVoiceBranch";
    branchSel.setAttribute("aria-label", "상담 지점 기준 선택");
    [
      { v: "hq", t: "대표상담(시험시간표)" },
      { v: "jayang", t: "자양센터(시험시간표)" },
      { v: "yongjeon", t: "용전센터(시험시간표)" }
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

    top.appendChild(tag);
    top.appendChild(branchSel);

    statusEl = document.createElement("div");
    statusEl.className = "cw-vstatus";
    statusEl.id = "cwVoiceStatus";

    prioRowEl = document.createElement("div");
    prioRowEl.className = "cw-vprio";
    prioRowEl.id = "cwVoicePriorityLinks";
    prioRowEl.innerHTML =
      '<a class="vp-tel" href="tel:0426720901">전화 우선 042-672-0901</a>' +
      '<a class="vp-kakao" href="https://pf.kakao.com/_lKDxnX/chat" target="_blank" rel="noopener">카카오톡 우선 상담</a>';

    askBtnEl = document.createElement("button");
    askBtnEl.type = "button";
    askBtnEl.className = "cw-vbtn";
    askBtnEl.id = "cwVoiceAskBtn";
    askBtnEl.addEventListener("click", startVoiceConsultation);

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

    var utterRow = document.createElement("div");
    utterRow.className = "cw-vutter";
    utterInputEl = document.createElement("input");
    utterInputEl.type = "text";
    utterInputEl.id = "cwVoiceUtterInput";
    utterInputEl.maxLength = 300;
    utterInputEl.placeholder = "마이크로 말씀하시거나 음성 발화를 입력하세요";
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
    sessBoxEl.appendChild(utterRow);

    vbar.appendChild(top);
    vbar.appendChild(statusEl);
    vbar.appendChild(prioRowEl);
    vbar.appendChild(askBtnEl);
    vbar.appendChild(sessBoxEl);

    var headerEl = panel.querySelector(".cw-h");
    if (headerEl && headerEl.nextSibling) {
      panel.insertBefore(vbar, headerEl.nextSibling);
    } else {
      panel.insertBefore(vbar, msgs);
    }

    // 로컬 시험 환경에서 ANTHROPIC_API_KEY가 없어도 상담창 진입 버튼(#cwFab)을 열 수 있도록 보장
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
