import React, { useEffect, useState, useRef, useCallback } from 'react';
import { socket, connectSocket, connectGuest } from './services/socket';
import { sound } from './services/sound';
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
  AlertOctagon
} from 'lucide-react';

function App() {
  const [gameState, setGameState] = useState(null);
  const gameStateRef = useRef(null);
  const [connected, setConnected] = useState(false);
  const [selectedAircraftId, setSelectedAircraftId] = useState(null);
  const [muted, setMuted] = useState(() => sound.isMuted());
  const [viewMode, setViewMode] = useState(() => {
    return localStorage.getItem('atc_token') ? 'controller' : 'login';
  });

  const prevAlertsRef = useRef({ raCount: 0, taCount: 0, emergencies: 0, completed: 0 });

  const handleCommand = useCallback((type, aircraftId, payload) => {
    socket.emit('command', { type, aircraftId, payload });
  }, []);

  useEffect(() => {
    const token = localStorage.getItem('atc_token');
    if (token) {
      connectSocket(token);
    }

    socket.on('connect', () => {
      setConnected(true);
    });

    socket.on('disconnect', () => {
      setConnected(false);
    });

    socket.on('connect_error', (err) => {
      console.error('Connection Error:', err.message);
      if (err.message === 'Unauthorized') {
        localStorage.removeItem('atc_token');
        socket.disconnect();
        setViewMode('login');
      }
    });

    socket.on('gameState', (data) => {
      gameStateRef.current = data;
    });

    // Throttle React DOM re-renders to 2 FPS to prevent CPU burnout
    const uiInterval = setInterval(() => {
      const latest = gameStateRef.current;
      if (latest) {
        setGameState(latest);

        // Trigger synthesized audio cues on meaningful state changes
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
      socket.off('connect');
      socket.off('disconnect');
      socket.off('connect_error');
      socket.off('gameState');
      clearInterval(uiInterval);
    };
  }, []);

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
      } else if (e.key.toLowerCase() === 'm') {
        const next = !sound.isMuted();
        sound.setMuted(next);
        setMuted(next);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [viewMode, handleCommand]);

  const handleLoginSuccess = (token) => {
    localStorage.setItem('atc_token', token);
    connectSocket(token);
    setViewMode('controller');
  };

  const handleGuestLogin = () => {
    connectGuest();
    setViewMode('passenger');
  };

  const handleLogout = () => {
    localStorage.removeItem('atc_token');
    socket.disconnect();
    setViewMode('login');
    setGameState(null);
    setSelectedAircraftId(null);
  };

  const toggleMute = () => {
    const next = !muted;
    sound.setMuted(next);
    setMuted(next);
    if (!next) sound.playClick();
  };

  // --- RENDERING ---

  if (viewMode === 'passenger') {
    return <PassengerDashboard gameState={gameState} connected={connected} onLogout={handleLogout} />;
  }

  if (viewMode === 'login') {
    return <LoginForm onLoginSuccess={handleLoginSuccess} onGuestLogin={handleGuestLogin} />;
  }

  // --- CONTROLLER VIEW ---

  const {
    aircrafts = [],
    runways = [],
    logs = [],
    weather = null,
    conflicts = [],
    paused = false
  } = gameState || {};

  const activeRA = conflicts.filter(c => c.type === 'RA').length;
  const activeTA = conflicts.filter(c => c.type === 'TA').length;

  return (
    <div className="min-h-screen lg:h-screen lg:overflow-hidden bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-slate-900 via-slate-950 to-black text-slate-200 font-sans selection:bg-emerald-500/30 flex flex-col">
      {/* Header */}
      <header className="bg-slate-900/85 backdrop-blur-md border-b border-slate-800/80 px-4 lg:px-6 py-3 flex flex-wrap justify-between items-center gap-3 shadow-[0_4px_30px_rgba(0,0,0,0.5)] relative z-20">
        {/* Brand */}
        <div className="flex items-center gap-3">
          <div className="bg-emerald-600 p-2 rounded-lg text-white shadow-[0_0_15px_rgba(5,150,105,0.4)]">
            <TowerControl size={22} />
          </div>
          <div>
            <h1 className="text-base lg:text-lg font-bold text-slate-100 tracking-tight leading-none">ATC COMMAND</h1>
            <p className="text-slate-500 text-[10px] uppercase tracking-widest mt-1">Airport Traffic Control System</p>
          </div>
        </div>

        {/* Right Actions: TCAS Alert, Pause, Audio, Exports, Connection */}
        <div className="flex flex-wrap items-center gap-2 lg:gap-3">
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

          <button
            onClick={() => {
              sound.playClick();
              handleCommand('TOGGLE_PAUSE');
            }}
            title="Pause / Resume Simulation (Space)"
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-[11px] font-mono font-bold border transition-colors ${
              paused
                ? 'bg-amber-600/90 border-amber-500 text-white'
                : 'border-slate-700 text-slate-300 hover:bg-slate-800 hover:text-white'
            }`}
          >
            {paused ? <Play size={12} /> : <Pause size={12} />}
            <span>{paused ? 'RESUME' : 'PAUSE'}</span>
          </button>

          <button
            onClick={toggleMute}
            title={muted ? 'Unmute Radio & TCAS Audio (M)' : 'Mute Audio (M)'}
            className={`p-1.5 rounded border transition-colors ${
              muted
                ? 'border-slate-800 text-slate-500 hover:text-slate-300'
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
            className="text-[11px] text-slate-500 hover:text-slate-200 font-mono uppercase tracking-wider px-2 py-1"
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
        {/* Left Panel: Flight List, Runways & Comms */}
        <div className="lg:col-span-4 xl:col-span-3 flex flex-col gap-2.5 h-[540px] lg:h-full min-h-0 overflow-hidden">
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

        {/* Center Panel: Radar View */}
        <div className="lg:col-span-8 xl:col-span-9 h-[500px] lg:h-full min-h-0 bg-slate-900/40 backdrop-blur-xl rounded-xl border border-slate-800/60 shadow-2xl overflow-hidden relative">
          <div className="absolute top-3 left-3 z-10 flex items-center gap-2 bg-slate-950/85 backdrop-blur px-3 py-1.5 rounded border border-slate-700/60">
            <Radio size={13} className={paused ? 'text-amber-400' : 'text-emerald-500 animate-pulse'} />
            <span className={`text-[11px] font-mono font-bold ${paused ? 'text-amber-400' : 'text-emerald-400'}`}>
              {paused ? 'RADAR HOLD' : 'RADAR ACTIVE'}
            </span>
          </div>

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
