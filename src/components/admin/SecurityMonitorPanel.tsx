import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Download,
  Globe,
  Laptop,
  Lock,
  Mail,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Unlock,
} from 'lucide-react';
import { useToast } from '../ui/Toast';
import { formatDate } from '../../lib/utils/format';
import { sanitizeCsvCell } from '../../lib/security/threatDetector';
import {
  toggleSecurityIpBlockAdmin,
  updateSecurityEventStatusAdmin,
  type SecurityMonitorResponse,
} from '../../services/lmsService';
import type { SecurityAttemptEvent, SecurityThreatSeverity, SecurityThreatType } from '../../types/lms';

const THREAT_LABELS: Record<SecurityThreatType, string> = {
  sql_injection: 'SQL Injection',
  xss_attempt: 'XSS / Script',
  nosql_injection: 'NoSQL Injection',
  path_traversal: 'Path / Secret Probe',
  command_injection: 'Command Injection',
  failed_login: 'Failed Sign-In',
  brute_force: 'Brute-Force Attack',
  unauthorized_admin_probe: 'Admin Escalation Probe',
  rate_limit_exceeded: 'Rate Limit Abuse',
  invalid_token: 'Forged / Invalid Token',
  webhook_tamper: 'Webhook Signature Tamper',
  suspicious_request: 'Suspicious Request',
};

const SEVERITY_TONES: Record<SecurityThreatSeverity, string> = {
  critical: 'text-rose-700 font-semibold',
  high: 'text-amber-700 font-semibold',
  medium: 'text-[#0B7A82] font-semibold',
  low: 'text-slate-600 font-medium',
};

type ThreatFilterGroup =
  | 'all'
  | 'injection'
  | 'probes'
  | 'auth'
  | 'rate_token';

export function SecurityMonitorPanel({
  monitor,
  loading,
  onRefresh,
  onJumpToUsers,
}: {
  monitor: SecurityMonitorResponse | null;
  loading: boolean;
  onRefresh: () => Promise<void>;
  onJumpToUsers: () => void;
}) {
  const { notify } = useToast();
  const [searchQuery, setSearchQuery] = useState('');
  const [groupFilter, setGroupFilter] = useState<ThreatFilterGroup>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'resolved'>('all');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const events = monitor?.events ?? [];
  const blocks = monitor?.blocks ?? [];
  const posture = monitor?.posture;

  const blockedHashes = useMemo(() => new Set(blocks.map((b) => b.ipHash)), [blocks]);

  const metrics = useMemo(() => {
    const totalAttempts = events.reduce((sum, ev) => sum + (ev.attemptCount || 1), 0);
    const criticalOrHigh = events.filter(
      (ev) => (ev.severity === 'critical' || ev.severity === 'high') && ev.status !== 'resolved'
    ).length;
    const blockedCount = events.filter((ev) => ev.status === 'blocked').length;
    const uniqueEmails = new Set(events.map((ev) => ev.attemptedEmail?.toLowerCase()).filter(Boolean)).size;
    const uniqueDevices = new Set(events.map((ev) => ev.ipHash)).size;
    return { totalAttempts, criticalOrHigh, blockedCount, uniqueEmails, uniqueDevices };
  }, [events]);

  const filteredEvents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return events.filter((ev) => {
      if (statusFilter === 'active' && ev.status === 'resolved') return false;
      if (statusFilter === 'resolved' && ev.status !== 'resolved') return false;

      if (groupFilter === 'injection') {
        if (!['sql_injection', 'xss_attempt', 'nosql_injection', 'command_injection'].includes(ev.threatType)) {
          return false;
        }
      } else if (groupFilter === 'probes') {
        if (!['path_traversal', 'unauthorized_admin_probe', 'suspicious_request'].includes(ev.threatType)) {
          return false;
        }
      } else if (groupFilter === 'auth') {
        if (!['failed_login', 'brute_force'].includes(ev.threatType)) {
          return false;
        }
      } else if (groupFilter === 'rate_token') {
        if (!['rate_limit_exceeded', 'invalid_token', 'webhook_tamper'].includes(ev.threatType)) {
          return false;
        }
      }

      if (!q) return true;
      return [
        ev.threatType,
        THREAT_LABELS[ev.threatType],
        ev.attemptedEmail,
        ev.deviceName,
        ev.os,
        ev.browser,
        ev.location,
        ev.ipMasked,
        ev.targetPath,
        ev.indicator,
        ev.payloadSnippet,
      ]
        .filter(Boolean)
        .some((val) => String(val).toLowerCase().includes(q));
    });
  }, [events, groupFilter, statusFilter, searchQuery]);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  };

  const handleStatusChange = async (ev: SecurityAttemptEvent, nextStatus: SecurityAttemptEvent['status']) => {
    setBusyId(ev.eventId);
    try {
      await updateSecurityEventStatusAdmin(ev.eventId, nextStatus);
      await onRefresh();
      notify(nextStatus === 'resolved' ? 'Security incident marked resolved.' : 'Security incident reopened.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update security incident.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleBlockNetwork = async (ev: SecurityAttemptEvent) => {
    const isBlocked = blockedHashes.has(ev.ipHash);
    setBusyId(`block_${ev.ipHash}`);
    try {
      await toggleSecurityIpBlockAdmin({
        ipHash: ev.ipHash,
        ipMasked: ev.ipMasked,
        reason: `${THREAT_LABELS[ev.threatType]} (${ev.targetPath})`,
        action: isBlocked ? 'unblock' : 'block',
        durationHours: 24,
      });
      await onRefresh();
      notify(isBlocked ? 'Network unblocked.' : `Blocked ${ev.ipMasked} for 24 hours.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update block rule.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleExportCsv = () => {
    const headers = [
      'Timestamp',
      'Threat Type',
      'Severity',
      'Status',
      'Action Taken',
      'Attempts',
      'Attempted Email',
      'Actor UID',
      'Device',
      'OS',
      'Browser',
      'Automated',
      'Location',
      'Masked IP',
      'Method',
      'Target Path',
      'Indicator',
      'Payload Snippet',
    ];
    const rows = filteredEvents.map((ev) =>
      [
        ev.createdAt,
        THREAT_LABELS[ev.threatType] || ev.threatType,
        ev.severity,
        ev.status,
        ev.actionTaken,
        ev.attemptCount,
        ev.attemptedEmail || 'Anonymous',
        ev.actorUid || '',
        ev.deviceName,
        ev.os,
        ev.browser,
        ev.isAutomated ? 'Yes' : 'No',
        ev.location,
        ev.ipMasked,
        ev.httpMethod,
        ev.targetPath,
        ev.indicator,
        ev.payloadSnippet || '',
      ]
        .map(sanitizeCsvCell)
        .join(',')
    );
    const csv = [headers.map(sanitizeCsvCell).join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `waxbaro-security-attempts-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    notify('Security report exported as CSV.');
  };

  return (
    <div className="space-y-6">
      {/* Header + Actions */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-xl font-bold text-[#0F172A] [text-wrap:balance]">
              Security &amp; Threat Attempt Monitor
            </h2>
            <p className="mt-1 text-sm text-[#334155]">
              Inspect blocked SQL/NoSQL/XSS payloads, path probes, brute-force sign-ins, attempted emails, devices, and locations.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={refreshing || loading}
              onClick={handleRefresh}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#0F172A] bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              type="button"
              disabled={filteredEvents.length === 0}
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0F172A] rounded-lg hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </button>
          </div>
        </div>

        {/* 4-Column Tabular KPI Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 border border-slate-200 rounded-xl divide-y lg:divide-y-0 lg:divide-x divide-slate-200 bg-slate-50/50">
          <div className="p-4">
            <p className="text-xs font-medium text-slate-500">Flagged Attempts</p>
            <p className="mt-1 font-display text-2xl font-bold text-[#0F172A] tabular-nums">
              {metrics.totalAttempts}
            </p>
          </div>
          <div className="p-4">
            <p className="text-xs font-medium text-slate-500">Unresolved Critical / High</p>
            <p className="mt-1 font-display text-2xl font-bold text-rose-700 tabular-nums">
              {metrics.criticalOrHigh}
            </p>
          </div>
          <div className="p-4">
            <p className="text-xs font-medium text-slate-500">Blocked Events · Active Rules</p>
            <p className="mt-1 font-display text-2xl font-bold text-[#0B7A82] tabular-nums">
              {metrics.blockedCount} · {blocks.length}
            </p>
          </div>
          <div className="p-4">
            <p className="text-xs font-medium text-slate-500">Unique Emails · Networks</p>
            <p className="mt-1 font-display text-2xl font-bold text-[#0F172A] tabular-nums">
              {metrics.uniqueEmails} · {metrics.uniqueDevices}
            </p>
          </div>
        </div>

        {/* Filters */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {[
              { id: 'all' as const, label: 'All Threats' },
              { id: 'injection' as const, label: 'SQL / XSS / NoSQL' },
              { id: 'auth' as const, label: 'Logins & Brute Force' },
              { id: 'probes' as const, label: 'Admin & File Probes' },
              { id: 'rate_token' as const, label: 'Rate & Tokens' },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setGroupFilter(item.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  groupFilter === item.id
                    ? 'bg-white text-[#0F172A] shadow-xs'
                    : 'text-slate-600 hover:text-[#0F172A]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 sm:w-64">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search email, device, location..."
                className="w-full h-9 pl-8 pr-3 text-xs border border-slate-300 rounded-lg bg-white focus:outline-none focus:border-[#0B7A82]"
              />
            </div>
            <select
              aria-label="Filter by incident status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | 'active' | 'resolved')}
              className="h-9 px-3 text-xs font-medium border border-slate-300 rounded-lg bg-white text-[#0F172A]"
            >
              <option value="all">All Statuses</option>
              <option value="active">Active / Blocked</option>
              <option value="resolved">Resolved Only</option>
            </select>
          </div>
        </div>
      </div>

      {/* Active Network Blocks */}
      {blocks.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-base font-bold text-[#0F172A]">
              Active Network Blocks ({blocks.length})
            </h3>
            <span className="text-xs text-slate-500">Enforced immediately on `/api/*` requests</span>
          </div>
          <div className="divide-y divide-slate-100">
            {blocks.map((rule) => (
              <div key={rule.ipHash} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                <div className="space-y-0.5">
                  <div className="font-mono font-semibold text-[#0F172A]">
                    {rule.ipMasked} · ID {rule.ipHash}
                  </div>
                  <div className="text-slate-600">
                    Reason: {rule.reason} · Expires: {rule.expiresAt ? formatDate(rule.expiresAt) : 'Permanent'}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busyId === `block_${rule.ipHash}`}
                  onClick={async () => {
                    setBusyId(`block_${rule.ipHash}`);
                    try {
                      await toggleSecurityIpBlockAdmin({ ipHash: rule.ipHash, action: 'unblock' });
                      await onRefresh();
                      notify('Network block removed.');
                    } catch (err) {
                      notify(err instanceof Error ? err.message : 'Failed to unblock network.', 'error');
                    } finally {
                      setBusyId(null);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#0F172A] border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0"
                >
                  <Unlock className="w-3.5 h-3.5" />
                  Unblock Network
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Security Events List */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <h3 className="font-display text-base font-bold text-[#0F172A]">
            Captured Attempts ({filteredEvents.length})
          </h3>
          <span className="text-xs text-slate-500 tabular-nums">Newest first</span>
        </div>

        {loading && events.length === 0 ? (
          <div className="p-6 space-y-3">
            {[1, 2, 3].map((row) => (
              <div key={row} className="h-16 bg-slate-100 rounded-lg animate-pulse" />
            ))}
          </div>
        ) : filteredEvents.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <ShieldCheck className="w-8 h-8 text-[#0B7A82] mx-auto" />
            <p className="font-display text-base font-semibold text-[#0F172A]">
              No suspicious attempts match your current filter
            </p>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Real-time probes—including SQL/XSS/NoSQL inputs, failed sign-ins, rate-limit spikes, and forbidden admin requests—appear here automatically when detected.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {filteredEvents.map((ev) => {
              const networkBlocked = blockedHashes.has(ev.ipHash);
              return (
                <div key={ev.eventId} className="p-5 hover:bg-slate-50/60 transition-colors space-y-3">
                  <div className="flex flex-col md:flex-row md:items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className={SEVERITY_TONES[ev.severity]}>
                          {ev.severity.toUpperCase()} · {THREAT_LABELS[ev.threatType] || ev.threatType}
                        </span>
                        <span className="text-slate-300" aria-hidden="true">·</span>
                        <span className="font-medium text-[#0F172A]">{ev.actionTaken}</span>
                        {ev.attemptCount > 1 && (
                          <>
                            <span className="text-slate-300" aria-hidden="true">·</span>
                            <span className="font-mono font-semibold text-rose-700 tabular-nums">
                              {ev.attemptCount}x attempts
                            </span>
                          </>
                        )}
                        <span className="text-slate-300" aria-hidden="true">·</span>
                        <span className="font-mono text-slate-500 tabular-nums">
                          {new Date(ev.createdAt).toLocaleString()}
                        </span>
                      </div>

                      <p className="text-sm font-semibold text-[#0F172A]">{ev.indicator}</p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={busyId === ev.eventId}
                        onClick={() => handleStatusChange(ev, ev.status === 'resolved' ? 'detected' : 'resolved')}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-[#0F172A] bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                        {ev.status === 'resolved' ? 'Reopen' : 'Mark Resolved'}
                      </button>

                      <button
                        type="button"
                        disabled={busyId === `block_${ev.ipHash}`}
                        onClick={() => handleBlockNetwork(ev)}
                        className={`inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 ${
                          networkBlocked
                            ? 'bg-rose-50 text-rose-800 border border-rose-200 hover:bg-rose-100'
                            : 'bg-[#0F172A] text-white hover:bg-slate-800'
                        }`}
                      >
                        <Ban className="w-3.5 h-3.5" />
                        {networkBlocked ? 'Unblock IP (24h)' : 'Block IP (24h)'}
                      </button>
                    </div>
                  </div>

                  {/* Metadata Grid: Email, Device, Location, Target */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs text-slate-600">
                    <div className="flex items-start gap-2 min-w-0">
                      <Mail className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                      <div className="min-w-0">
                        <p className="text-[11px] text-slate-400">Attempted Email / Account</p>
                        <p className="font-medium text-[#0F172A] truncate">
                          {ev.attemptedEmail || 'Anonymous / Unauthenticated'}
                        </p>
                        {ev.actorUid && (
                          <button
                            type="button"
                            onClick={onJumpToUsers}
                            className="text-[11px] text-[#0B7A82] hover:underline font-mono"
                          >
                            UID: {ev.actorUid.slice(0, 10)}… ({ev.actorRole || 'user'})
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="flex items-start gap-2 min-w-0">
                      <Laptop className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                      <div className="min-w-0">
                        <p className="text-[11px] text-slate-400">Device &amp; OS</p>
                        <p className="font-medium text-[#0F172A] truncate">{ev.deviceName}</p>
                        <p className="text-[11px] text-slate-500">
                          {ev.os} · {ev.browser}
                          {ev.isAutomated ? ' · Automated tool' : ''}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-start gap-2 min-w-0">
                      <Globe className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                      <div className="min-w-0">
                        <p className="text-[11px] text-slate-400">Location &amp; Network</p>
                        <p className="font-medium text-[#0F172A] truncate">{ev.location}</p>
                        <p className="text-[11px] font-mono text-slate-500">
                          {ev.ipMasked} · {ev.ipHash.slice(0, 8)}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-start gap-2 min-w-0">
                      <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                      <div className="min-w-0">
                        <p className="text-[11px] text-slate-400">Target Endpoint</p>
                        <p className="font-mono font-medium text-[#0F172A] truncate">
                          {ev.httpMethod} {ev.targetPath}
                        </p>
                        <p className="text-[11px] text-slate-500 capitalize">Status: {ev.status}</p>
                      </div>
                    </div>
                  </div>

                  {ev.payloadSnippet && (
                    <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg font-mono text-xs text-slate-700 break-all">
                      Payload: {ev.payloadSnippet}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Important Hardening Checklist ("Things Not to Forget") */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div>
          <h3 className="font-display text-base font-bold text-[#0F172A]">
            Important Security Protections Checklist
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Live status of critical controls beyond attack logging—check any item marked Recommended Action.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          {[
            {
              title: 'SQL / NoSQL / XSS & Path Probe Blocker',
              ok: true,
              detail: 'Active across URLs, query parameters, API payloads, and login/contact/search forms.',
            },
            {
              title: 'Brute-Force & API Rate Limiting',
              ok: posture?.rateLimitingEnabled ?? true,
              detail: 'Sliding-window limits on API routes; 5+ failed sign-ins in 15 min escalate to Brute-Force alerts.',
            },
            {
              title: 'Strong Account Password Policy',
              ok: posture?.strongPasswordsEnforced ?? true,
              detail: 'Requires 8+ characters with uppercase, lowercase, number, and special symbol on signup.',
            },
            {
              title: 'Admin Custom Claims & Self-Lockout Guard',
              ok: posture?.customClaimsEnforced ?? true,
              detail: 'Verified Firebase Auth claims enforced across APIs, Firestore Rules, and Storage Rules.',
            },
            {
              title: 'Firebase App Check Bot Protection',
              ok: posture?.appCheckEnforced ?? false,
              detail: posture?.appCheckEnforced
                ? 'Strictly enforced (ENFORCE_APP_CHECK=true) on protected API endpoints.'
                : 'Optional: currently permissive. Add Fraud Defense site key & set ENFORCE_APP_CHECK=true when ready.',
            },
            {
              title: 'Google Cloud API Key & Firestore Rules Sync',
              ok: false,
              detail: 'Remember: publish updated firestore.rules in Firebase Console → waxbaro, and restrict your Web API key by domain in Google Cloud Credentials.',
              advisory: true,
            },
          ].map((item) => (
            <div key={item.title} className="p-3.5 border border-slate-200 rounded-lg flex items-start gap-2.5">
              {item.ok ? (
                <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              ) : item.advisory ? (
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              ) : (
                <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              )}
              <div className="space-y-0.5">
                <p className="font-semibold text-[#0F172A]">
                  {item.title} ·{' '}
                  <span className={item.ok ? 'text-emerald-700' : 'text-amber-700'}>
                    {item.ok ? 'Active' : item.advisory ? 'Verify in Console' : 'Optional / Off'}
                  </span>
                </p>
                <p className="text-slate-600 leading-relaxed">{item.detail}</p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
