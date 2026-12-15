import { ChartsCard } from '../components/Charts';
import { ControlPanel } from '../components/ControlPanel';
import { Kpis } from '../components/Kpis';
import { AlarmLog, Balances, CmdLogPanel, DeviceStatus, Transactions } from '../components/Panels';

export function Dashboard() {
  return (
    <>
      <Kpis />
      <div className="main-grid">
        <ChartsCard />
        <ControlPanel />
      </div>
      <div className="bottom-grid">
        <DeviceStatus />
        <Transactions />
        <Balances />
      </div>
      <div className="log-grid">
        <AlarmLog />
        <CmdLogPanel />
      </div>
    </>
  );
}
