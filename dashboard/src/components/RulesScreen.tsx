"use client";

import React, { useState } from "react";
import type { RuleItem } from "../lib/types";
import { Button, Card, Drawer, EmptyState, Pill } from "./ui";

export function RulesScreen({
  rules,
  onApprove,
  onDelete,
  onCreate,
  onUpdate,
}: {
  rules: RuleItem[];
  onApprove: (id: number) => void;
  onDelete: (id: number) => void;
  onCreate: (payload: {
    route_pattern: string;
    json_path: string;
    rule_type: "ignore" | "mask" | "tolerance";
    reason: string;
  }) => void;
  onUpdate: (
    oldId: number,
    payload: {
      route_pattern: string;
      json_path: string;
      rule_type: "ignore" | "mask" | "tolerance";
      reason: string;
      approved: boolean;
    }
  ) => void;
}) {
  const [editing, setEditing] = useState<RuleItem | null>(null);
  const [creating, setCreating] = useState(false);

  const [routePattern, setRoutePattern] = useState("GET /api/products");
  const [jsonPath, setJsonPath] = useState("$.items[*].promo_badge");
  const [ruleType, setRuleType] = useState<"ignore" | "mask" | "tolerance">("ignore");
  const [reason, setReason] = useState("");

  const suggested = rules.filter((r) => !r.approved);
  const activeRules = rules.filter((r) => r.approved);

  const openEdit = (rule: RuleItem) => {
    setEditing(rule);
    setRoutePattern(rule.route_pattern);
    setJsonPath(rule.json_path);
    setRuleType(
      rule.rule_type === "mask" || rule.rule_type === "tolerance" ? rule.rule_type : "ignore"
    );
    setReason(rule.reason);
  };

  const openCreate = () => {
    setCreating(true);
    setRoutePattern("GET /api/orders/{id}");
    setJsonPath("$.meta.generated_at");
    setRuleType("ignore");
    setReason("");
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 32 }}>
      {/* Suggested rules at top */}
      <Card style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div>
            <div className="overline" style={{ marginBottom: 4 }}>
              Pending review
            </div>
            <h2 style={{ margin: 0, fontSize: 16, lineHeight: "24px", fontWeight: 600, letterSpacing: "-0.01em" }}>
              Suggested rules
            </h2>
          </div>
          <Button variant="secondary" size="sm" onClick={openCreate}>
            Add rule
          </Button>
        </div>

        {suggested.length === 0 ? (
          <p style={{ margin: 0, fontSize: 13, color: "var(--text-secondary)" }}>
            No suggested rules waiting for approval.
          </p>
        ) : (
          <div style={{ display: "flex", flexDirection: "column" }}>
            {suggested.map((r) => (
              <div
                key={r.id}
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 12,
                  padding: "12px 0",
                  borderTop: "1px solid var(--line)",
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <code style={{ fontSize: 13, color: "var(--text-primary)" }}>{r.json_path}</code>
                    <Pill color="var(--review)" tint="var(--review-tint)">
                      {r.rule_type}
                    </Pill>
                  </div>
                  <div style={{ fontSize: 12, color: "var(--text-tertiary)", marginTop: 4 }}>
                    <code>{r.route_pattern}</code> · {r.reason || "Suggested from recurring non-blocking diffs."}
                  </div>
                </div>
                <div style={{ display: "flex", gap: 8 }}>
                  <Button variant="primary" size="sm" onClick={() => onApprove(r.id)}>
                    Approve
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => onDelete(r.id)}>
                    Dismiss
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Active rules table */}
      <Card style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        <h2 style={{ margin: 0, fontSize: 16, lineHeight: "24px", fontWeight: 600, letterSpacing: "-0.01em" }}>
          Normalization rules
        </h2>
        {activeRules.length === 0 ? (
          <EmptyState
            message="No normalization rules configured yet."
            actionLabel="Add rule"
            onAction={openCreate}
          />
        ) : (
          <div className="sp-table-wrap">
            <table className="sp-table">
              <thead>
                <tr>
                  <th>Route pattern</th>
                  <th>JSON path</th>
                  <th>Type</th>
                  <th>Created by</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {activeRules.map((r) => (
                  <tr key={r.id} data-clickable="true" onClick={() => openEdit(r)}>
                    <td>
                      <code style={{ fontSize: 12.5 }}>{r.route_pattern}</code>
                    </td>
                    <td>
                      <code style={{ fontSize: 12.5 }}>{r.json_path}</code>
                    </td>
                    <td>
                      <Pill color="var(--info)" tint="var(--info-tint)" dot={false}>
                        {r.rule_type}
                      </Pill>
                    </td>
                    <td style={{ color: "var(--text-secondary)" }}>
                      {r.created_by === "ai-rule-agent" ? "Suggested" : r.created_by || "Engineer"}
                    </td>
                    <td>
                      <Pill color="var(--approve)" tint="var(--approve-tint)">
                        Active
                      </Pill>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Edit drawer (--shadow-3) */}
      <Drawer open={editing !== null} title="Edit rule" onClose={() => setEditing(null)}>
        <form
          style={{ display: "flex", flexDirection: "column", gap: 16 }}
          onSubmit={(e) => {
            e.preventDefault();
            if (!editing) return;
            onUpdate(editing.id, {
              route_pattern: routePattern,
              json_path: jsonPath,
              rule_type: ruleType,
              reason,
              approved: editing.approved,
            });
            setEditing(null);
          }}
        >
          <div>
            <label className="overline" style={{ display: "block", marginBottom: 6 }}>
              Route pattern
            </label>
            <input
              className="sp-input mono"
              value={routePattern}
              onChange={(e) => setRoutePattern(e.target.value)}
            />
          </div>
          <div>
            <label className="overline" style={{ display: "block", marginBottom: 6 }}>
              JSON path
            </label>
            <input
              className="sp-input mono"
              value={jsonPath}
              onChange={(e) => setJsonPath(e.target.value)}
            />
          </div>
          <div>
            <label className="overline" style={{ display: "block", marginBottom: 6 }}>
              Type
            </label>
            <select
              className="sp-select"
              value={ruleType}
              onChange={(e) => setRuleType(e.target.value as "ignore" | "mask" | "tolerance")}
            >
              <option value="ignore">ignore</option>
              <option value="mask">mask</option>
              <option value="tolerance">tolerance</option>
            </select>
          </div>
          <div>
            <label className="overline" style={{ display: "block", marginBottom: 6 }}>
              Reason
            </label>
            <textarea
              className="sp-textarea"
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 8, marginTop: 8 }}>
            <Button
              variant="destructive"
              onClick={() => {
                if (editing) onDelete(editing.id);
                setEditing(null);
              }}
            >
              Delete rule
            </Button>
            <div style={{ display: "flex", gap: 8 }}>
              <Button variant="ghost" onClick={() => setEditing(null)}>
                Cancel
              </Button>
              <Button variant="primary" type="submit">
                Save changes
              </Button>
            </div>
          </div>
        </form>
      </Drawer>

      {/* Create drawer */}
      <Drawer open={creating} title="Add normalization rule" onClose={() => setCreating(false)}>
        <form
          style={{ display: "flex", flexDirection: "column", gap: 16 }}
          onSubmit={(e) => {
            e.preventDefault();
            onCreate({
              route_pattern: routePattern,
              json_path: jsonPath,
              rule_type: ruleType,
              reason: reason || "Added from rule manager",
            });
            setCreating(false);
          }}
        >
          <div>
            <label className="overline" style={{ display: "block", marginBottom: 6 }}>
              Route pattern
            </label>
            <input
              className="sp-input mono"
              value={routePattern}
              onChange={(e) => setRoutePattern(e.target.value)}
              required
            />
          </div>
          <div>
            <label className="overline" style={{ display: "block", marginBottom: 6 }}>
              JSON path
            </label>
            <input
              className="sp-input mono"
              value={jsonPath}
              onChange={(e) => setJsonPath(e.target.value)}
              required
            />
          </div>
          <div>
            <label className="overline" style={{ display: "block", marginBottom: 6 }}>
              Type
            </label>
            <select
              className="sp-select"
              value={ruleType}
              onChange={(e) => setRuleType(e.target.value as "ignore" | "mask" | "tolerance")}
            >
              <option value="ignore">ignore</option>
              <option value="mask">mask</option>
              <option value="tolerance">tolerance</option>
            </select>
          </div>
          <div>
            <label className="overline" style={{ display: "block", marginBottom: 6 }}>
              Reason
            </label>
            <textarea
              className="sp-textarea"
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Explain why this field should be normalized"
            />
          </div>
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
            <Button variant="ghost" onClick={() => setCreating(false)}>
              Cancel
            </Button>
            <Button variant="primary" type="submit">
              Create rule
            </Button>
          </div>
        </form>
      </Drawer>
    </div>
  );
}
