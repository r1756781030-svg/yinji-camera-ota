(function (global) {
  'use strict';

  const YinjiApp = global.YinjiApp;

  function isSupported() {
    return Boolean(
      typeof global.VideoEncoder === 'function' &&
      typeof global.VideoFrame === 'function' &&
      global.Mp4Muxer &&
      global.Mp4Muxer.Muxer
    );
  }

  async function pickVideoEncoderConfig(width, height, bitrate, fps) {
    const codecs = [
      'avc1.640028', // High Profile Level 4.0 (1080p)
      'avc1.4d4028', // Main Profile Level 4.0
      'avc1.420028', // Baseline Level 4.0
      'avc1.42E01F', // Constrained Baseline Level 3.1 (720p)
      'avc1.42E01E'  // Baseline Level 3.0
    ];
    for (const codec of codecs) {
      const cfg = {
        codec,
        width,
        height,
        bitrate,
        framerate: fps,
        avc: { format: 'avc' }
      };
      try {
        const res = await global.VideoEncoder.isConfigSupported(cfg);
        if (res && res.supported) return res.config || cfg;
      } catch {}
    }
    return null;
  }

  async function pickAudioEncoderConfig(preferredSampleRate) {
    if (typeof global.AudioEncoder !== 'function' || typeof global.AudioData !== 'function') {
      return null;
    }
    const rates = preferredSampleRate ? [preferredSampleRate, 48000, 44100] : [48000, 44100];
    const tried = new Set();
    for (const sr of rates) {
      if (tried.has(sr)) continue;
      tried.add(sr);
      const cfg = {
        codec: 'mp4a.40.2',
        numberOfChannels: 1,
        sampleRate: sr,
        bitrate: 128000
      };
      try {
        const res = await global.AudioEncoder.isConfigSupported(cfg);
        if (res && res.supported) return res.config || cfg;
      } catch {}
    }
    return null;
  }

  /**
   * 创建标准非碎片化 Fast-Start MP4 录制会话（ftyp + moov + mdat，精确毫秒时长，小米/华为/OPPO/vivo/微信 100% 秒播）
   * @param {{ canvas: HTMLCanvasElement, audioStream?: MediaStream|null, fps?: number, videoBitrate?: number, autoCapture?: boolean }} opts
   */
  async function createSession(opts) {
    const {
      canvas,
      audioStream = null,
      fps = 30,
      videoBitrate = 8000000,
      autoCapture = true
    } = opts;

    const width = Math.max(2, Math.floor((canvas.width || 720) / 2) * 2);
    const height = Math.max(2, Math.floor((canvas.height || 1280) / 2) * 2);
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;

    const vConfig = await pickVideoEncoderConfig(width, height, videoBitrate, fps);
    if (!vConfig) {
      throw new Error('当前设备不支持 WebCodecs H.264 硬件编码');
    }

    // 检查是否同时启用标准 AAC 录音
    let audioCtx = null;
    let audioNode = null;
    let audioSource = null;
    let audioMuteGain = null;
    let audioEncoder = null;
    let aConfig = null;
    let audioSampleCursor = 0;

    const hasMic = Boolean(audioStream && audioStream.getAudioTracks && audioStream.getAudioTracks().length > 0);
    if (hasMic) {
      try {
        const AudioCtx = global.AudioContext || global.webkitAudioContext;
        if (AudioCtx) {
          audioCtx = new AudioCtx();
          if (audioCtx.state === 'suspended') await audioCtx.resume().catch(() => {});
          aConfig = await pickAudioEncoderConfig(audioCtx.sampleRate);
          if (!aConfig) {
            audioCtx.close().catch(() => {});
            audioCtx = null;
          }
        }
      } catch {
        if (audioCtx) audioCtx.close().catch(() => {});
        audioCtx = null;
        aConfig = null;
      }
    }

    const target = new global.Mp4Muxer.ArrayBufferTarget();
    const muxerOpts = {
      target,
      video: { codec: 'avc', width, height },
      fastStart: 'in-memory',
      firstTimestampBehavior: 'offset'
    };
    if (aConfig) {
      muxerOpts.audio = {
        codec: 'aac',
        numberOfChannels: aConfig.numberOfChannels,
        sampleRate: aConfig.sampleRate
      };
    }

    const muxer = new global.Mp4Muxer.Muxer(muxerOpts);

    let encodeError = null;
    const videoEncoder = new global.VideoEncoder({
      output: (chunk, meta) => {
        try {
          muxer.addVideoChunk(chunk, meta);
        } catch (e) {
          encodeError = e;
        }
      },
      error: (e) => {
        encodeError = e;
      }
    });
    videoEncoder.configure(vConfig);

    let stopped = false;
    let frameIndex = 0;
    let startPerfMs = performance.now();
    let lastTimestampUs = -1;
    let timerId = null;

    if (aConfig && audioCtx) {
      try {
        audioEncoder = new global.AudioEncoder({
          output: (chunk, meta) => {
            try {
              muxer.addAudioChunk(chunk, meta);
            } catch {}
          },
          error: () => {}
        });
        audioEncoder.configure(aConfig);

        const onlyAudio = new MediaStream(audioStream.getAudioTracks());
        audioSource = audioCtx.createMediaStreamSource(onlyAudio);
        audioNode = audioCtx.createScriptProcessor(2048, 1, 1);
        audioMuteGain = audioCtx.createGain();
        audioMuteGain.gain.value = 0;

        const sr = audioCtx.sampleRate;
        audioNode.onaudioprocess = (ev) => {
          if (stopped || !audioEncoder || audioEncoder.state !== 'configured') return;
          if (audioEncoder.encodeQueueSize > 8) return;
          try {
            const input = ev.inputBuffer.getChannelData(0);
            const pcm = new Float32Array(input.length);
            pcm.set(input);
            const tsUs = Math.round((audioSampleCursor * 1000000) / sr);
            audioSampleCursor += pcm.length;
            const audioData = new global.AudioData({
              format: 'f32-planar',
              sampleRate: sr,
              numberOfFrames: pcm.length,
              numberOfChannels: 1,
              timestamp: tsUs,
              data: pcm
            });
            audioEncoder.encode(audioData);
            audioData.close();
          } catch {}
        };

        audioSource.connect(audioNode);
        audioNode.connect(audioMuteGain);
        audioMuteGain.connect(audioCtx.destination);
      } catch {
        audioEncoder = null;
      }
    }

    function encodeFrameAt(timestampUs, durationUs) {
      if (stopped || encodeError || videoEncoder.state !== 'configured') return;
      if (videoEncoder.encodeQueueSize > 4) return;
      let ts = Math.max(0, Math.round(timestampUs));
      if (ts <= lastTimestampUs) ts = lastTimestampUs + Math.round(1000000 / fps);
      lastTimestampUs = ts;

      let frame = null;
      try {
        frame = new global.VideoFrame(canvas, {
          timestamp: ts,
          duration: Math.round(durationUs || 1000000 / fps)
        });
        const keyFrame = frameIndex % fps === 0;
        videoEncoder.encode(frame, { keyFrame });
        frameIndex++;
      } catch (e) {
        encodeError = e;
      } finally {
        if (frame) frame.close();
      }
    }

    if (autoCapture) {
      startPerfMs = performance.now();
      // 立即捕获第 0 帧关键帧，杜绝首帧黑屏
      encodeFrameAt(0, Math.round(1000000 / fps));
      const intervalMs = Math.max(20, Math.round(1000 / fps));
      timerId = setInterval(() => {
        if (stopped) return;
        const elapsedUs = Math.round((performance.now() - startPerfMs) * 1000);
        encodeFrameAt(elapsedUs, intervalMs * 1000);
      }, intervalMs);
    }

    async function stop() {
      if (stopped) return null;
      stopped = true;
      if (timerId) {
        clearInterval(timerId);
        timerId = null;
      }
      // 断掉音频采集管线
      try {
        if (audioNode) {
          audioNode.onaudioprocess = null;
          audioNode.disconnect();
        }
        if (audioSource) audioSource.disconnect();
        if (audioMuteGain) audioMuteGain.disconnect();
      } catch {}

      try {
        if (videoEncoder && videoEncoder.state === 'configured') {
          await videoEncoder.flush();
          videoEncoder.close();
        }
      } catch {}

      try {
        if (audioEncoder && audioEncoder.state === 'configured') {
          await audioEncoder.flush();
          audioEncoder.close();
        }
      } catch {}

      if (audioCtx) {
        audioCtx.close().catch(() => {});
        audioCtx = null;
      }

      if (frameIndex === 0) {
        throw new Error('未采集到有效视频帧');
      }

      muxer.finalize();
      return new Blob([target.buffer], { type: 'video/mp4' });
    }

    return {
      encodeFrameAt,
      stop,
      hasAudio: Boolean(audioEncoder),
      getFrameCount: () => frameIndex
    };
  }

  YinjiApp.mp4Recorder = {
    isSupported,
    createSession
  };
})(window);
