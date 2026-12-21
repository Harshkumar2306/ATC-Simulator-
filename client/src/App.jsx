import React, { useEffect, useState, useRef, useCallback } from 'react';
import { socket, connectSocket, connectGuest } from './services/socket';
import { sound } from './services/sound';
import { voice } from './services/voice';
import RadarView from './components/RadarView';
import FlightList from './components/FlightList';
import LogPanel from './components/LogPanel';
import LoginForm from './components/LoginForm';
import PassengerDashboard from './components/PassengerDashboard';
import RunwayStatus from './components/RunwayStatus';
import {
  TowerControl,
  Radio,
  Play,
  Pause,
  Volume2,
  VolumeX,
  AlertOctagon,
  Mic,
  MicOff,
  AlertCircle,
  X,
  Users
} from 'lucide-react';

function App() {
  const [gameState, setGameState] = useState(null);
  const [logs, setLogs] = useState([]);
  const gameStateRef = useRef(null);
  const [connected, setConnected] = useState(false);
  const [selectedAircraftId, setSelectedAircraftId] = useState(null);
  const [muted, setMuted] = useState(() => sound.isMuted());
  const [micOn, setMicOn] = useState(false);
  const [localSpeaking, setLocalSpeaking] = useState(false);
  const [voicePeers, setVoicePeers] = useState([]);
  const [voiceMode, setVoiceMode] = useState('off'); // 'off' | 'waiting' | 'connecting' | 'p2p' | 'relay'
  const [playbackBlocked, setPlaybackBlocked] = useState(false);
  const [operatorName, setOperatorName] = useState(() => localStorage.getItem('atc_operator_name') || 'Controller');
  const [showNameEditor, setShowNameEditor] = useState(false);
  const [nameDraft, setNameDraft] = useState(() => localStorage.getItem('atc_operator_name') || '');
  const [toast, setToast] = useState(null); // { message, tone: 'error' | 'info' }
  const toastTimerRef = useRef(null);
  const [viewMode, setViewMode] = useState(() => {
    return localStorage.getItem('atc_token') ? 'controller' : 'login';
  });

  const prevAlertsRef = useRef({ raCount: 0, taCount: 0, emergencies: 0, completed: 0 });

  const showToast = useCallback((message, tone = 'error') => {
    setToast({ message, tone });
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 3500);
  }, []);

  const handleCommand = useCallback((type, aircraftId, payload) => {
    socket.emit('command', { type, aircraftId, payload });
  }, []);

  // Wire voice engine callbacks
  useEffect(() => {
    voice.onError = (msg) => {
      sound.playError();
      showToast(msg, 'error');
      setMicOn(false);
    };
    voice.onLocalSpeaking = (speaking) => {
      setLocalSpeaking(speaking);
    };
    voice.onStatusChange = (mode) => {
      setVoiceMode(mode);
    };
    voice.onPlaybackBlocked = (blocked) => {
      setPlaybackBlocked(blocked);
    };
    return () => {
      voice.onError = null;
      voice.onLocalSpeaking = null;
      voice.onStatusChange = null;
      voice.onPlaybackBlocked = null;
      voice.leave();
    };
  }, [showToast]);

  // Strict Simultaneous Gate: live voice active ONLY when BOTH Mic AND Speaker are ON
  const voiceActive = viewMode === 'controller' && connected && micOn && !muted;
  useEffect(() => {
    if (voiceActive) {
      voice.join(operatorName);
    } else {
      voice.leave();
    }
  }, [voiceActive, operatorName]);

  useEffect(() => {
    const token = localStorage.getItem('atc_token');
    if (token) {
      connectSocket(token);
    }

    const onConnect = () => setConnected(true);
    const onDisconnect = () => {
      setConnected(false);
      setVoicePeers([]);
      voice.leave();
    };
    const onConnectError = (err) => {
      console.error('Connection Error:', err.message);
      if (err.message === 'Unauthorized') {
        localStorage.removeItem('atc_token');
        socket.disconnect();
        setViewMode('login');
      }
    };
    const onGameState = (data) => {
      gameStateRef.current = data;
    };
    const onInitialLogs = (initial) => {
      if (Array.isArray(initial)) setLogs(initial.slice(-80));
    };
    const onLog = (entry) => {
      if (!entry) return;
      setLogs(prev => {
        const next = prev.length >= 80 ? prev.slice(-79) : prev;
        return [...next, entry];
      });
    };
    const onLogsCleared = () => setLogs([]);
    const onCommandError = (err) => {
      sound.playError();
      showToast(err?.message || 'Command rejected.', 'error');
    };
    const onVoicePeers = (peers) => {
      if (Array.isArray(peers)) {
        setVoicePeers(peers);
        voice.updatePeers(peers, socket.id);
      }
    };

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('connect_error', onConnectError);
    socket.on('gameState', onGameState);
    socket.on('initialLogs', onInitialLogs);
    socket.on('log', onLog);
    socket.on('logsCleared', onLogsCleared);
    socket.on('commandError', onCommandError);
    socket.on('voice:peers', onVoicePeers);

    // Throttle React DOM re-renders to 2 FPS to prevent CPU burnout
    const uiInterval = setInterval(() => {
      const latest = gameStateRef.current;
      if (latest) {
        setGameState(latest);

        const raCount = (latest.conflicts || []).filter(c => c.type === 'RA').length;
        const taCount = (latest.conflicts || []).filter(c => c.type === 'TA').length;
        const emergencies = (latest.aircrafts || []).filter(a => a.emergency).length;
        const completed = (latest.metrics?.landed || 0) + (latest.metrics?.departed || 0);

        const prev = prevAlertsRef.current;
        if (raCount > prev.raCount || emergencies > prev.emergencies) {
          sound.playAlert();
        } else if (taCount > prev.taCount) {
          sound.playCaution();
        } else if (completed > prev.completed) {
          sound.playSuccess();
        }
        prevAlertsRef.current = { raCount, taCount, emergencies, completed };
      }
    }, 500);

    return () => {
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('connect_error', onConnectError);
      socket.off('gameState', onGameState);
      socket.off('initialLogs', onInitialLogs);
      socket.off('log', onLog);
      socket.off('logsCleared', onLogsCleared);
      socket.off('commandError', onCommandError);
      socket.off('voice:peers', onVoicePeers);
      clearInterval(uiInterval);
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, [showToast]);

  // Global keyboard shortcuts for controller mode
  useEffect(() => {
    if (viewMode !== 'controller') return;

    const handleKeyDown = (e) => {
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      if (e.code === 'Space') {
        e.preventDefault();
        sound.playClick();
        handleCommand('TOGGLE_PAUSE');
      } else if (e.code === 'Escape') {
        setSelectedAircraftId(null);
        setShowNameEditor(false);
      } else if (e.key.toLowerCase() === 'm') {
        const next = !sound.isMuted();
        sound.setMuted(next);
        setMuted(next);
        if (next) setMicOn(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [viewMode, handleCommand]);

  const handleLoginSuccess = (token, name) => {
    const clean = (name || '').trim().slice(0, 32) || 'Controller';
    setOperatorName(clean);
    setNameDraft(clean);
    localStorage.setItem('atc_token', token);
    localStorage.setItem('atc_operator_name', clean);
    connectSocket(token);
    setViewMode('controller');
  };

  const handleGuestLogin = () => {
    connectGuest();
    setViewMode('passenger');
  };

  const handleLogout = () => {
    voice.leave();
    setMicOn(false);
    localStorage.removeItem('atc_token');
    socket.disconnect();
    setViewMode('login');
    setGameState(null);
    setLogs([]);
    setVoicePeers([]);
    setSelectedAircraftId(null);
  };

  const toggleMute = () => {
    const nextMuted = !muted;
    sound.setMuted(nextMuted);
    setMuted(nextMuted);
    if (nextMuted) {
      if (micOn) {
        setMicOn(false);
        showToast('Speaker muted — live voice disconnected.', 'info');
      }
    } else {
      voice.unlockAudio();
      sound.playClick();
    }
  };

  const toggleMic = () => {
    if (!micOn && muted) {
      showToast('Open Speaker too — live voice works only when both Mic & Speaker are ON.', 'info');
      return;
    }
    const next = !micOn;
    if (next) {
      voice.unlockAudio();
    }
    setMicOn(next);
    if (next) {
      sound.playClick();
      if (!operatorName || operatorName === 'Controller') {
        setNameDraft(operatorName === 'Controller' ? '' : operatorName);
        setShowNameEditor(true);
      }
    }
  };

  const saveOperatorName = (e) => {
    e.preventDefault();
    const clean = nameDraft.trim().slice(0, 32) || 'Controller';
    setOperatorName(clean);
    localStorage.setItem('atc_operator_name', clean);
    voice.rename(clean);
    setShowNameEditor(false);
    showToast(`Radio ID set to "${clean}".`, 'info');
  };

  // --- RENDERING ---

  if (viewMode === 'passenger') {
    return <PassengerDashboard gameState={gameState} connected={connected} onLogout={handleLogout} />;
  }

  if (viewMode === 'login') {
    return <LoginForm onLoginSuccess={handleLoginSuccess} onGuestLogin={handleGuestLogin} />;
  }

  const {
    aircrafts = [],
    runways = [],
    weather = null,
    conflicts = [],
    paused = false
  } = gameState || {};

  const activeRA = conflicts.filter(c => c.type === 'RA').length;
  const activeTA = conflicts.filter(c => c.type === 'TA').length;

  const activeSpeakers = voicePeers.filter(p => p.speaking);
  const speakingLabel = activeSpeakers.length > 0
    ? activeSpeakers.map(p => (p.id === socket.id ? `${p.name} (You)` : p.name)).join(', ') +
      (activeSpeakers.length === 1 ? ' is saying...' : ' are speaking...')
    : localSpeaking && voiceActive
    ? `${operatorName} (You) is saying...`
    : null;

  return (
    <div className="min-h-screen lg:h-screen lg:overflow-hidden bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-slate-900 via-slate-950 to-black text-slate-200 font-sans selection:bg-emerald-500/30 flex flex-col">
      {/* Toast Notification */}
      {toast && (
        <div className={`fixed bottom-5 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2.5 px-4 py-2.5 rounded-xl shadow-2xl text-xs font-mono backdrop-blur-md animate-fade-slide border ${
          toast.tone === 'info'
            ? 'bg-sky-950/95 border-sky-500/60 text-sky-100'
            : 'bg-red-950/95 border-red-500/70 text-red-100'
        }`}>
          <AlertCircle size={14} className={toast.tone === 'info' ? 'text-sky-400 shrink-0' : 'text-red-400 shrink-0'} />
          <span>{toast.message}</span>
          <button
            onClick={() => setToast(null)}
            aria-label="Dismiss notification"
            className="opacity-70 hover:opacity-100 ml-1 focus:outline-none"
          >
            <X size={13} />
          </button>
        </div>
      )}

      {/* Header */}
      <header className="bg-slate-900/85 backdrop-blur-md border-b border-slate-800/80 px-4 lg:px-6 py-3 flex flex-wrap justify-between items-center gap-3 shadow-[0_4px_30px_rgba(0,0,0,0.5)] relative z-20">
        <div className="flex items-center gap-3">
          <div className="bg-emerald-600 p-2 rounded-lg text-white shadow-[0_0_15px_rgba(5,150,105,0.4)]">
            <TowerControl size={22} />
          </div>
          <div>
            <h1 className="text-base lg:text-lg font-bold text-slate-100 tracking-tight leading-none">ATC COMMAND</h1>
            <p className="text-slate-500 text-[10px] uppercase tracking-widest mt-1">Airport Traffic Control System</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 lg:gap-2.5">
          {(activeRA > 0 || activeTA > 0) && (
            <div className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-mono font-bold animate-pulse ${
              activeRA > 0
                ? 'bg-red-950/80 border-red-500/80 text-red-300'
                : 'bg-yellow-950/80 border-yellow-500/70 text-yellow-300'
            }`}>
              <AlertOctagon size={13} />
              <span>TCAS {activeRA > 0 ? `${activeRA} RA` : `${activeTA} TA`}</span>
            </div>
          )}

          {/* Voice Frequency Peer Count / Name Button */}
          <div className="relative">
            <button
              onClick={() => {
                setNameDraft(operatorName);
                setShowNameEditor(v => !v);
              }}
              aria-label="Set controller radio name"
              title={`Radio ID: ${operatorName} (click to edit)`}
              className={`flex items-center gap-1.5 px-2 py-1 rounded border text-[10px] font-mono transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-sky-400 ${
                voiceActive
                  ? 'border-sky-600/70 bg-sky-950/50 text-sky-300'
                  : voicePeers.length > 0
                  ? 'border-emerald-700/60 bg-emerald-950/40 text-emerald-300'
                  : 'border-slate-800 text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'
              }`}
            >
              <Users size={12} />
              <span className="max-w-[90px] truncate hidden sm:inline">{operatorName}</span>
              {voicePeers.length > 0 && (
                <span className="px-1 rounded bg-emerald-600/30 text-emerald-200 font-bold">{voicePeers.length}</span>
              )}
            </button>

            {showNameEditor && (
              <form
                onSubmit={saveOperatorName}
                className="absolute right-0 mt-2 w-60 bg-slate-950/95 border border-slate-700 rounded-xl p-3 shadow-2xl z-40 space-y-2 backdrop-blur-md"
              >
                <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
                  Your Radio Name
                </div>
                <input
                  type="text"
                  autoFocus
                  maxLength={32}
                  value={nameDraft}
                  onChange={(e) => setNameDraft(e.target.value)}
                  placeholder="e.g. Harsh Kumar"
                  className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-mono text-slate-100 focus:outline-none focus:border-emerald-500"
                />
                <div className="flex justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => setShowNameEditor(false)}
                    className="px-2 py-1 text-[10px] font-mono text-slate-400 hover:text-white"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[10px] font-mono font-bold"
                  >
                    Save
                  </button>
                </div>
              </form>
            )}
          </div>

          <button
            onClick={() => {
              sound.playClick();
              handleCommand('TOGGLE_PAUSE');
            }}
            aria-label={paused ? 'Resume simulation' : 'Pause simulation'}
            title="Pause / Resume Simulation (Space)"
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-[11px] font-mono font-bold border transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-emerald-400 ${
              paused
                ? 'bg-amber-600/90 border-amber-500 text-white'
                : 'border-slate-700 text-slate-300 hover:bg-slate-800 hover:text-white'
            }`}
          >
            {paused ? <Play size={12} /> : <Pause size={12} />}
            <span>{paused ? 'RESUME' : 'PAUSE'}</span>
          </button>

          {/* Live Voice Mic Button (active only when Speaker is also ON) */}
          <div className="flex items-center gap-1">
            <button
              onClick={toggleMic}
              aria-label={voiceActive ? 'Disable live microphone' : 'Enable live microphone'}
              title={
                muted
                  ? 'Turn Speaker ON first to use live voice comms'
                  : voiceActive
                  ? 'Live voice active — click to close mic'
                  : 'Open Mic to talk with other controllers on frequency'
              }
              className={`p-1.5 rounded border transition-all focus:outline-none focus-visible:ring-1 focus-visible:ring-sky-400 ${
                voiceActive
                  ? localSpeaking
                    ? 'border-emerald-400 bg-emerald-600/30 text-emerald-300 shadow-[0_0_12px_rgba(16,185,129,0.5)]'
                    : 'border-sky-500/80 bg-sky-950/60 text-sky-300 shadow-[0_0_10px_rgba(56,189,248,0.25)]'
                  : 'border-slate-800 text-slate-500 hover:text-slate-300 hover:border-slate-700'
              }`}
            >
              {voiceActive ? <Mic size={14} /> : <MicOff size={14} />}
            </button>
            {voiceActive && voiceMode !== 'off' && (
              <span
                title={
                  voiceMode === 'p2p'
                    ? 'Direct peer-to-peer WebRTC audio'
                    : voiceMode === 'relay'
                    ? 'Server-relayed audio (works across mobile 4G/5G & Wi-Fi)'
                    : voiceMode === 'connecting'
                    ? 'Negotiating voice connection...'
                    : 'Waiting for another controller to open Mic & Speaker'
                }
                className={`px-1.5 py-0.5 rounded border text-[9px] font-mono font-bold uppercase tracking-wider ${
                  voiceMode === 'p2p'
                    ? 'border-emerald-600/60 bg-emerald-950/60 text-emerald-300'
                    : voiceMode === 'relay'
                    ? 'border-sky-600/60 bg-sky-950/60 text-sky-300'
                    : voiceMode === 'connecting'
                    ? 'border-amber-600/60 bg-amber-950/60 text-amber-300'
                    : 'border-slate-700 bg-slate-900/70 text-slate-400'
                }`}
              >
                {voiceMode === 'p2p'
                  ? 'P2P'
                  : voiceMode === 'relay'
                  ? 'RELAY'
                  : voiceMode === 'connecting'
                  ? 'SYNC'
                  : 'WAIT'}
              </span>
            )}
          </div>

          {/* Speaker Button */}
          <button
            onClick={toggleMute}
            aria-label={muted ? 'Unmute speaker' : 'Mute speaker'}
            title={muted ? 'Unmute Speaker (M)' : 'Mute Speaker (also turns off live voice)'}
            className={`p-1.5 rounded border transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-emerald-400 ${
              muted
                ? 'border-slate-800 text-slate-500 hover:text-slate-300 hover:border-slate-700'
                : 'border-emerald-800/60 bg-emerald-950/40 text-emerald-400 hover:bg-emerald-900/40'
            }`}
          >
            {muted ? <VolumeX size={14} /> : <Volume2 size={14} />}
          </button>

          <a
            href={(import.meta.env.VITE_API_URL || '') + '/export'}
            className="text-[11px] font-mono uppercase tracking-wider px-2.5 py-1 rounded border border-slate-700 hover:bg-slate-800 text-slate-300 transition-colors"
          >
            CSV
          </a>
          <a
            href={(import.meta.env.VITE_API_URL || '') + '/export/pdf'}
            className="text-[11px] font-mono uppercase tracking-wider px-2.5 py-1 rounded border border-emerald-900/60 hover:bg-emerald-900/30 text-emerald-400 transition-colors"
          >
            PDF Report
          </a>
          <button
            onClick={handleLogout}
            className="text-[11px] text-slate-500 hover:text-slate-200 font-mono uppercase tracking-wider px-2 py-1 focus:outline-none"
          >
            [ Logout ]
          </button>

          <div className={`flex items-center gap-2 text-[11px] font-mono px-3 py-1 rounded-full ${
            connected ? 'bg-emerald-900/30 text-emerald-400 border border-emerald-800' : 'bg-red-900/30 text-red-400 border border-red-800'
          }`}>
            <span className={`w-2 h-2 rounded-full ${connected ? 'bg-emerald-500 animate-pulse' : 'bg-red-500'}`} />
            <span className="hidden sm:inline">{connected ? 'SYSTEM ONLINE' : 'OFFLINE'}</span>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="p-3 lg:p-4 grid grid-cols-1 lg:grid-cols-12 gap-3 lg:gap-4 flex-1 min-h-0 overflow-y-auto lg:overflow-hidden">
        {/* Left Panel */}
        <div className="lg:col-span-4 xl:col-span-3 flex flex-col gap-2.5 h-[560px] lg:h-full min-h-0 overflow-hidden">
          <div className="min-h-0 overflow-hidden flex flex-col" style={{ flex: 3 }}>
            <FlightList
              aircrafts={aircrafts}
              runways={runways}
              conflicts={conflicts}
              selectedAircraftId={selectedAircraftId}
              onSelectAircraft={setSelectedAircraftId}
              onCommand={handleCommand}
            />
          </div>

          <div className="shrink-0">
            <RunwayStatus
              runways={runways}
              aircrafts={aircrafts}
              weather={weather}
              onCommand={handleCommand}
              onSelectAircraft={setSelectedAircraftId}
            />
          </div>

          <div className="min-h-0 overflow-hidden flex flex-col" style={{ flex: 0.9 }}>
            <LogPanel
              logs={logs}
              onClear={() => handleCommand('CLEAR_LOGS')}
            />
          </div>
        </div>

        {/* Radar View */}
        <div className="lg:col-span-8 xl:col-span-9 h-[500px] lg:h-full min-h-0 bg-slate-900/40 backdrop-blur-xl rounded-xl border border-slate-800/60 shadow-2xl overflow-hidden relative">
          <div className="absolute top-3 left-3 z-10 flex items-center gap-2 bg-slate-950/85 backdrop-blur px-3 py-1.5 rounded border border-slate-700/60 pointer-events-none">
            <Radio size={13} className={paused ? 'text-amber-400' : 'text-emerald-500 animate-pulse'} />
            <span className={`text-[11px] font-mono font-bold ${paused ? 'text-amber-400' : 'text-emerald-400'}`}>
              {paused ? 'RADAR HOLD' : 'RADAR ACTIVE'}
            </span>
          </div>

          {/* Live Controller Speaking Banner */}
          {speakingLabel && (
            <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 bg-emerald-950/90 border border-emerald-400/70 text-emerald-200 px-3.5 py-1.5 rounded-full shadow-[0_0_20px_rgba(16,185,129,0.4)] backdrop-blur-md text-[11px] font-mono font-bold pointer-events-none animate-fade-slide">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              <Mic size={12} className="text-emerald-300" />
              <span>{speakingLabel}</span>
            </div>
          )}

          {/* Mobile Autoplay Unlock Prompt */}
          {voiceActive && playbackBlocked && (
            <button
              onClick={() => voice.unlockAudio()}
              className="absolute top-14 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 bg-amber-950/95 hover:bg-amber-900 border border-amber-400/80 text-amber-100 px-4 py-1.5 rounded-full shadow-xl text-[11px] font-mono font-bold transition-colors animate-fade-slide"
            >
              <Volume2 size={13} className="text-amber-300" />
              <span>Tap to enable audio</span>
            </button>
          )}

          <RadarView
            aircrafts={aircrafts}
            runways={runways}
            weather={weather}
            conflicts={conflicts}
            paused={paused}
            selectedAircraftId={selectedAircraftId}
            onSelectAircraft={setSelectedAircraftId}
            onCommand={handleCommand}
          />
        </div>
      </main>
    </div>
  );
}

export default App;
