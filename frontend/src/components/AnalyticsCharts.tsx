import React from 'react';
import {
  ResponsiveContainer,
  ComposedChart,
  BarChart,
  Bar,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  Legend,
  CartesianGrid,
  PieChart,
  Pie,
  Cell,
} from 'recharts';

const tooltipStyle = {
  backgroundColor: '#0f172a',
  borderColor: '#334155',
  borderRadius: '12px',
  fontSize: '12px',
};

const fmtMoney = (n?: number | null) =>
  `₹${(Number(n) || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;

const fmtMoneyDec = (n?: number | null) =>
  `₹${(Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const AnalyticsCashflowChart: React.FC<{ data: any[] }> = ({ data }) => (
  <ResponsiveContainer width="100%" height="100%">
    <ComposedChart data={data}>
      <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
      <XAxis dataKey="month" stroke="#64748b" fontSize={11} />
      <YAxis stroke="#64748b" fontSize={11} tickFormatter={(v) => `₹${(v / 100000).toFixed(1)}L`} />
      <Tooltip formatter={(value: any) => fmtMoney(Number(value))} contentStyle={tooltipStyle} />
      <Legend wrapperStyle={{ fontSize: '11px', paddingTop: '10px' }} />
      <Bar dataKey="total_payable" name="Total Billed (₹)" fill="#10b981" radius={[4, 4, 0, 0]} />
      <Bar dataKey="paid_amount" name="Bill-Matched Paid (₹)" fill="#38bdf8" radius={[4, 4, 0, 0]} />
      <Line type="monotone" dataKey="receipts_collected" name="Bank Receipts Total (₹)" stroke="#f59e0b" strokeWidth={2.5} dot={{ r: 3 }} />
    </ComposedChart>
  </ResponsiveContainer>
);

export const AnalyticsChargeDonut: React.FC<{ data: any[] }> = ({ data }) => (
  <ResponsiveContainer width="100%" height="100%">
    <PieChart>
      <Pie data={data} dataKey="value" nameKey="name" cx="50%" cy="50%" innerRadius={42} outerRadius={68} paddingAngle={3}>
        {data.map((entry, idx) => (
          <Cell key={idx} fill={entry.color} />
        ))}
      </Pie>
      <Tooltip
        formatter={(value: any) => fmtMoneyDec(Number(value))}
        contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', borderRadius: '10px', fontSize: '11px' }}
      />
    </PieChart>
  </ResponsiveContainer>
);

export const AnalyticsEnergyPenaltyChart: React.FC<{ data: any[] }> = ({ data }) => (
  <ResponsiveContainer width="100%" height="100%">
    <BarChart data={data}>
      <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
      <XAxis dataKey="month" stroke="#64748b" fontSize={11} />
      <YAxis yAxisId="left" stroke="#14b8a6" fontSize={11} />
      <YAxis yAxisId="right" orientation="right" stroke="#f43f5e" fontSize={11} />
      <Tooltip contentStyle={tooltipStyle} />
      <Legend wrapperStyle={{ fontSize: '11px' }} />
      <Bar yAxisId="left" dataKey="billed_kwh" name="Billed Energy (kWh)" fill="#14b8a6" radius={[4, 4, 0, 0]} />
      <Bar yAxisId="right" dataKey="rebate_loss" name="Rebate Forfeited (₹)" fill="#f43f5e" radius={[4, 4, 0, 0]} />
      <Bar yAxisId="right" dataKey="dps_rs" name="DPS Penalty (₹)" fill="#f59e0b" radius={[4, 4, 0, 0]} />
    </BarChart>
  </ResponsiveContainer>
);

export const DashboardEnergyMixChart: React.FC<{ data: any[] }> = ({ data }) => (
  <ResponsiveContainer width="100%" height="100%">
    <BarChart data={data}>
      <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
      <XAxis dataKey="month" stroke="#64748b" fontSize={11} />
      <YAxis stroke="#64748b" fontSize={11} />
      <Tooltip contentStyle={tooltipStyle} labelStyle={{ color: '#f8fafc' }} />
      <Legend wrapperStyle={{ fontSize: '11px', paddingTop: '10px' }} />
      <Bar dataKey="eb_units" name="EB Grid (kWh)" fill="#10b981" radius={[4, 4, 0, 0]} />
      <Bar dataKey="solar_units" name="Solar Gen (kWh)" fill="#38bdf8" radius={[4, 4, 0, 0]} />
      <Bar dataKey="dg_units" name="DG Gen (kWh)" fill="#f59e0b" radius={[4, 4, 0, 0]} />
    </BarChart>
  </ResponsiveContainer>
);
