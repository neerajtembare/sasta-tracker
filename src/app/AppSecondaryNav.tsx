import React from 'react';
import { BarChart3, Gauge, Home, Map as MapIcon, Settings } from 'lucide-react';
import type { AppTab } from '../App';
import { AppTheme } from '../shared/types';

interface AppSecondaryNavProps {
  currentTab: AppTab;
  theme: AppTheme;
  isOnCrewRadar: boolean;
  isRecordingLive: boolean;
  hasAnalysis: boolean;
  onSelectTab: (tab: AppTab) => void;
  onOpenSettings: () => void;
}

export const AppSecondaryNav: React.FC<AppSecondaryNavProps> = ({
  currentTab,
  theme,
  isOnCrewRadar,
  isRecordingLive,
  hasAnalysis,
  onSelectTab,
  onOpenSettings,
}) => {
  if (currentTab === 'crew') return null;
  const isLight = theme === 'light';

  const landscapeTabs: Array<{
    tab: AppTab;
    label: string;
    title: string;
    ariaLabel: string;
    activeClass: string;
    icon: React.ReactNode;
  }> = [
    {
      tab: 'home',
      label: 'Home',
      title: 'Home Dashboard',
      ariaLabel: 'Home Dashboard',
      activeClass: isLight ? 'text-cyan-700 bg-cyan-50 font-black' : 'text-cyan-400 bg-cyan-500/15 font-black',
      icon: <Home className="w-4 h-4" />,
    },
    {
      tab: 'crew',
      label: 'Map',
      title: 'Live Map',
      ariaLabel: 'Open Live Map',
      activeClass: '',
      icon: <MapIcon className="w-4 h-4" />,
    },
    {
      tab: 'cockpit',
      label: 'Ride',
      title: 'Ride Cockpit',
      ariaLabel: 'Open Ride Cockpit',
      activeClass: isLight ? 'text-emerald-700 bg-emerald-50 font-black' : 'text-emerald-400 bg-emerald-500/15 font-black',
      icon: <Gauge className="w-4 h-4" />,
    },
    {
      tab: 'analysis',
      label: 'Rides',
      title: 'My Rides',
      ariaLabel: 'Open My Rides',
      activeClass: isLight ? 'text-sky-700 bg-sky-50 font-black' : 'text-sky-400 bg-sky-500/15 font-black',
      icon: <BarChart3 className="w-4 h-4" />,
    },
  ];

  const bottomTabs: Array<{
    id: string;
    tab: AppTab;
    label: string;
    activeClass: string;
    hoverClass: string;
    icon: React.ReactNode;
    dot?: React.ReactNode;
  }> = [
    {
      id: 'mobile-tab-home',
      tab: 'home',
      label: 'Home',
      activeClass: isLight ? 'text-cyan-700 font-black' : 'text-cyan-400 font-black',
      hoverClass: isLight ? 'text-slate-600 hover:text-cyan-700' : 'text-[#8f9ca8] hover:text-cyan-400',
      icon: <Home className="w-5 h-5" />,
    },
    {
      id: 'mobile-tab-crew',
      tab: 'crew',
      label: 'Map',
      activeClass: '',
      hoverClass: isLight ? 'text-slate-600 hover:text-cyan-700' : 'text-[#8f9ca8] hover:text-cyan-400',
      icon: <MapIcon className="w-5 h-5" />,
      dot: isOnCrewRadar ? <span className="w-2 h-2 rounded-full bg-cyan-400 absolute -top-0.5 -right-1" /> : null,
    },
    {
      id: 'mobile-tab-cockpit',
      tab: 'cockpit',
      label: 'Ride',
      activeClass: isLight ? 'text-emerald-700 font-black' : 'text-emerald-400 font-black',
      hoverClass: isLight ? 'text-slate-600 hover:text-emerald-700' : 'text-[#8f9ca8] hover:text-emerald-400',
      icon: <Gauge className="w-5 h-5" />,
      dot: isRecordingLive ? <span className="w-2.5 h-2.5 rounded-full bg-rose-500 ring-2 ring-rose-500/30 absolute -top-0.5 -right-1" /> : null,
    },
    {
      id: 'mobile-tab-rides',
      tab: 'analysis',
      label: hasAnalysis ? 'Stats' : 'My Rides',
      activeClass: isLight ? 'text-sky-700 font-black' : 'text-sky-400 font-black',
      hoverClass: isLight ? 'text-slate-600 hover:text-slate-900' : 'text-[#8f9ca8] hover:text-white',
      icon: <BarChart3 className="w-5 h-5" />,
      dot: hasAnalysis ? <span className="w-2 h-2 rounded-full bg-emerald-500 absolute -top-0.5 -right-1" /> : null,
    },
  ];

  return (
    <>
      {/* Mobile Landscape Left Thumb Rail (Motorcycle Handlebar Mount Mode) */}
      <nav
        aria-label="Mobile Landscape Navigation Dock"
        className={`hidden mobile-landscape-dock fixed left-0 top-0 bottom-0 min-w-[3.5rem] w-auto pr-1 z-50 flex-col items-center justify-around py-2 backdrop-blur-lg border-r shadow-2xl transition-colors ${
          isLight ? 'bg-white/95 border-slate-200 text-slate-600' : 'bg-[#0d131a]/95 border-[#1e2a38] text-[#8f9ca8]'
        }`}
        style={{
          paddingTop: 'max(0.35rem, var(--safe-top, 0px))',
          paddingBottom: 'max(0.35rem, var(--safe-bottom, 0px))',
          paddingLeft: 'max(0.35rem, var(--safe-left, 0px))',
        }}
      >
        {landscapeTabs.map(item => (
          <button
            key={item.tab}
            type="button"
            onClick={() => onSelectTab(item.tab)}
            className={`flex flex-col items-center justify-center p-1.5 rounded-xl transition-all cursor-pointer ${
              currentTab === item.tab && item.activeClass
                ? item.activeClass
                : isLight
                  ? 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                  : 'hover:text-white hover:bg-white/5'
            }`}
            title={item.title}
            aria-label={item.ariaLabel}
          >
            {item.icon}
            <span className="text-[8px] font-mono uppercase font-bold mt-0.5">{item.label}</span>
          </button>
        ))}

        <button
          type="button"
          onClick={onOpenSettings}
          className={`flex flex-col items-center justify-center p-1.5 rounded-xl transition-all cursor-pointer ${
            isLight ? 'text-slate-600 hover:text-cyan-700 hover:bg-slate-100' : 'hover:text-cyan-300 hover:bg-white/5'
          }`}
          title="App Settings"
          aria-label="Open App Settings"
        >
          <Settings className="w-4 h-4" />
          <span className="text-[8px] font-mono uppercase font-bold mt-0.5">Prefs</span>
        </button>
      </nav>

      {/* Mobile Bottom Navigation Bar */}
      <nav
        style={{ paddingBottom: 'max(0.5rem, env(safe-area-inset-bottom))' }}
        className={`md:hidden mobile-bottom-nav fixed bottom-0 left-0 right-0 z-40 backdrop-blur-lg border-t px-2 py-1.5 flex items-center justify-around font-mono shadow-2xl transition-colors ${
          isLight ? 'bg-white/95 border-slate-200 text-slate-600' : 'bg-[#0d131a]/95 border-[#1e2a38] text-[#8f9ca8]'
        }`}
        aria-label="Mobile Bottom Navigation"
      >
        {bottomTabs.map(item => (
          <button
            key={item.id}
            id={item.id}
            type="button"
            onClick={() => onSelectTab(item.tab)}
            className={`flex flex-col items-center gap-0.5 relative cursor-pointer transition-all flex-1 py-1 ${
              currentTab === item.tab && item.activeClass ? item.activeClass : item.hoverClass
            }`}
          >
            <div className="relative">
              {item.icon}
              {item.dot}
            </div>
            <span className="text-[10px] uppercase tracking-wider font-bold">{item.label}</span>
          </button>
        ))}
      </nav>
    </>
  );
};
