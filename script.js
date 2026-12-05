(function () {
  "use strict";

  var video = document.getElementById("cam");
  var stage = document.getElementById("stage");
  var noCam = document.getElementById("noCam");
  var noCamText = document.getElementById("noCamText");
  var btnCamera = document.getElementById("btnCamera");
  var btnArm = document.getElementById("btnArm");
  var statusPill = document.getElementById("statusPill");
  var statusText = document.getElementById("statusText");
  var refTime = document.getElementById("refTime");
  var meterFill = document.getElementById("meterFill");
  var meterNum = document.getElementById("meterNum");
  var meterMark = document.getElementById("meterMark");
  var sens = document.getElementById("sens");
  var sensDesc = document.getElementById("sensDesc");
  var optSound = document.getElementById("optSound");
  var optVibrate = document.getElementById("optVibrate");
  var btnTest = document.getElementById("btnTest");
  var overlay = document.getElementById("alarmOverlay");
  var btnStop = document.getElementById("btnStop");
  var canvas = document.getElementById("work");
  var ctx = canvas.getContext("2d", { willReadFrequently: true });

  var W = 128, H = 96;
  var stream = null;
  var camReady = false;
  var armed = false;
  var alarming = false;
  var refFrame = null;        // Float32Array grayscale reference
  var sampleTimer = null;
  var overCount = 0;
  var armedAt = 0;
  var wakeLock = null;

  // Sensitivity: slider 1..10 -> trigger threshold on the 0..100 meter.
  // Higher slider = more sensitive = lower threshold.
  function threshold() {
    var s = parseInt(sens.value, 10); // 1..10
    return Math.round(46 - s * 3.4);  // s=1 -> ~43, s=6 -> ~26, s=10 -> ~12
  }
  function sensLabel() {
    var s = parseInt(sens.value, 10);
    if (s <= 3) return "<b>Pouco sensível:</b> só dispara quando o caminhão anda bastante. Bom se o caminhão trepida muito parado.";
    if (s <= 7) return "<b>Equilibrado (recomendado):</b> dispara quando o caminhão da frente sai do lugar e abre espaço na fila.";
    return "<b>Muito sensível:</b> dispara com pouco movimento. Bom para fila que anda de pouquinho em pouquinho, mas pode apitar com trepidação.";
  }
  function updateSensUI() {
    sensDesc.innerHTML = sensLabel();
    meterMark.style.left = threshold() + "%";
  }
  sens.addEventListener("input", updateSensUI);
  updateSensUI();

  /* ---------------- Camera ---------------- */
  function startCamera() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      noCamText.innerHTML = "Este navegador não libera a câmera aqui dentro. Abra a página no <b>Chrome</b> ou no <b>Safari</b> do celular para usar o monitoramento.";
      return;
    }
    var constraints = {
      video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 960 } },
      audio: false
    };
    navigator.mediaDevices.getUserMedia(constraints).then(function (s) {
      stream = s;
      video.srcObject = s;
      video.play().catch(function () {});
      camReady = true;
      noCam.style.display = "none";
      btnCamera.style.display = "none";
      btnArm.style.display = "flex";
      setStatus("", "Câmera ligada");
      startSampling();
    }).catch(function (err) {
      var msg = "Não consegui abrir a câmera.";
      if (err && (err.name === "NotAllowedError" || err.name === "SecurityError")) {
        msg = "A permissão da câmera foi negada. Toque no cadeado/ícone da barra de endereço do navegador, permita a <b>câmera</b> para esta página e tente de novo.";
      } else if (err && err.name === "NotFoundError") {
        msg = "Nenhuma câmera foi encontrada neste aparelho.";
      }
      noCamText.innerHTML = msg;
      btnCamera.textContent = "Tentar de novo";
    });
  }
  btnCamera.addEventListener("click", function () {
    ensureAudio(); // unlock audio on a user gesture
    startCamera();
  });

  /* ---------------- Frame sampling / motion ---------------- */
  function grabGray() {
    if (!camReady || video.readyState < 2) return null;
    ctx.drawImage(video, 0, 0, W, H);
    var data;
    try { data = ctx.getImageData(0, 0, W, H).data; } catch (e) { return null; }
    var out = new Float32Array(W * H);
    for (var i = 0, j = 0; i < data.length; i += 4, j++) {
      out[j] = data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
    }
    return out;
  }

  function diffScore(a, b) {
    // Mean absolute difference, scaled to 0..100 (25 gray levels avg = 100 cap feel)
    var sum = 0, n = a.length;
    for (var i = 0; i < n; i++) sum += Math.abs(a[i] - b[i]);
    var mean = sum / n;              // 0..255
    return Math.min(100, mean * 2.2);
  }

  function startSampling() {
    if (sampleTimer) return;
    sampleTimer = setInterval(sample, 250);
  }

  function sample() {
    var cur = grabGray();
    if (!cur) return;
    if (!refFrame) { setMeter(0); return; }
    var score = diffScore(cur, refFrame);
    setMeter(score);
    if (!armed || alarming) return;
    // Grace period right after arming: let exposure settle.
    if (Date.now() - armedAt < 1500) return;
    if (score >= threshold()) {
      overCount++;
      if (overCount >= 3) triggerAlarm(); // ~750ms sustained
    } else {
      overCount = 0;
      // Slow drift compensation so sunlight/exposure changes don't false-trigger:
      // blend reference 2% toward current frame only while scene looks still.
      for (var i = 0; i < cur.length; i++) refFrame[i] += (cur[i] - refFrame[i]) * 0.02;
    }
  }

  function setMeter(score) {
    var v = Math.round(score);
    meterNum.textContent = v;
    meterFill.style.width = v + "%";
    meterFill.className = "meter-fill" + (score >= threshold() ? " over" : score >= threshold() * 0.6 ? " hot" : "");
  }

  /* ---------------- Arm / disarm ---------------- */
  function takeReference() {
    var f = grabGray();
    if (f) {
      refFrame = f;
      var d = new Date();
      refTime.textContent = ("0" + d.getHours()).slice(-2) + ":" + ("0" + d.getMinutes()).slice(-2);
    }
  }

  function arm() {
    takeReference();
    if (!refFrame) return;
    armed = true;
    armedAt = Date.now();
    overCount = 0;
    stage.classList.add("armed");
    btnArm.textContent = "Desligar monitoramento";
    btnArm.classList.add("armed");
    setStatus("on", "Monitorando");
    requestWakeLock();
  }
  function disarm() {
    armed = false;
    stage.classList.remove("armed");
    btnArm.textContent = "Ativar monitoramento";
    btnArm.classList.remove("armed");
    setStatus("", "Câmera ligada");
    releaseWakeLock();
  }
  btnArm.addEventListener("click", function () {
    ensureAudio();
    if (armed) disarm(); else arm();
  });

  function setStatus(cls, text) {
    statusPill.className = "status-pill" + (cls ? " " + cls : "");
    statusText.textContent = text;
  }

  /* ---------------- Wake lock ---------------- */
  function requestWakeLock() {
    if ("wakeLock" in navigator) {
      navigator.wakeLock.request("screen").then(function (wl) { wakeLock = wl; }).catch(function () {});
    }
  }
  function releaseWakeLock() {
    if (wakeLock) { try { wakeLock.release(); } catch (e) {} wakeLock = null; }
  }
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "visible" && armed) requestWakeLock();
  });

  /* ---------------- Alarm: sound + vibration ---------------- */
  var audioCtx = null, sirenNodes = null, sirenTimer = null, vibTimer = null;

  function ensureAudio() {
    if (!audioCtx) {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (AC) audioCtx = new AC();
    }
    if (audioCtx && audioCtx.state === "suspended") audioCtx.resume();
  }

  function startSiren() {
    if (!optSound.checked || !audioCtx) return;
    ensureAudio();
    var osc = audioCtx.createOscillator();
    var gain = audioCtx.createGain();
    osc.type = "square";
    gain.gain.value = 0.0001;
    osc.connect(gain); gain.connect(audioCtx.destination);
    var t = audioCtx.currentTime;
    gain.gain.setValueAtTime(0.22, t);
    osc.start();
    var high = true;
    osc.frequency.setValueAtTime(880, t);
    sirenTimer = setInterval(function () {
      if (!audioCtx) return;
      high = !high;
      osc.frequency.setValueAtTime(high ? 880 : 620, audioCtx.currentTime);
    }, 420);
    sirenNodes = { osc: osc, gain: gain };
  }
  function stopSiren() {
    if (sirenTimer) { clearInterval(sirenTimer); sirenTimer = null; }
    if (sirenNodes) {
      try { sirenNodes.osc.stop(); } catch (e) {}
      try { sirenNodes.gain.disconnect(); } catch (e) {}
      sirenNodes = null;
    }
  }
  function startVibrate() {
    if (!optVibrate.checked || !navigator.vibrate) return;
    var pattern = [600, 250, 600, 250, 900];
    navigator.vibrate(pattern);
    vibTimer = setInterval(function () { navigator.vibrate(pattern); }, 2750);
  }
  function stopVibrate() {
    if (vibTimer) { clearInterval(vibTimer); vibTimer = null; }
    if (navigator.vibrate) navigator.vibrate(0);
  }

  function triggerAlarm() {
    if (alarming) return;
    alarming = true;
    overlay.classList.add("show");
    setStatus("alarm", "Fila andou!");
    startSiren();
    startVibrate();
  }

  function stopAlarm(rearm) {
    alarming = false;
    overlay.classList.remove("show");
    stopSiren();
    stopVibrate();
    overCount = 0;
    if (rearm && camReady) {
      // Fresh reference from where the truck ahead is now, keep monitoring.
      setTimeout(function () {
        takeReference();
        armed = true;
        armedAt = Date.now();
        setStatus("on", "Monitorando");
      }, 600);
    }
  }
  btnStop.addEventListener("click", function () { stopAlarm(true); });

  btnTest.addEventListener("click", function () {
    ensureAudio();
    triggerAlarm();
  });

  // If user unchecks sound/vibration mid-alarm, honor it live.
  optSound.addEventListener("change", function () { if (alarming && !optSound.checked) stopSiren(); });
  optVibrate.addEventListener("change", function () { if (alarming && !optVibrate.checked) stopVibrate(); });
})();

// Registra o service worker (necessário para instalar como app e usar offline)
if ("serviceWorker" in navigator) {
  window.addEventListener("load", function () {
    navigator.serviceWorker.register("sw.js").catch(function () {});
  });
}
