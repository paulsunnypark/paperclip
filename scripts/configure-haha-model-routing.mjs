#!/usr/bin/env node

import { createRequire } from "node:module";

const requireFromDb = createRequire(new URL("../packages/db/package.json", import.meta.url));
const postgres = requireFromDb("postgres");

const apply = process.argv.includes("--apply");
const databaseUrl = process.env.PAPERCLIP_DATABASE_URL
  ?? "postgres://paperclip:paperclip@127.0.0.1:54329/paperclip";
const companyPrefix = process.env.PAPERCLIP_COMPANY_PREFIX ?? "HAH";

const cloudRoute = {
  apiFormat: "openai",
  baseUrl: "https://openrouter.ai/api/v1",
  model: "deepseek/deepseek-v4-pro",
  fallbackBaseUrl: "http://127.0.0.1:18767/v1",
  fallbackModel: "Ternary-Bonsai-27B-Q2_0.gguf",
  timeoutSec: 180,
  fallbackTimeoutSec: 900,
};

const localRoute = {
  apiFormat: "openai",
  baseUrl: "http://127.0.0.1:18767/v1",
  model: "Ternary-Bonsai-27B-Q2_0.gguf",
  fallbackBaseUrl: "https://openrouter.ai/api/v1",
  fallbackModel: "deepseek/deepseek-v4-pro",
  timeoutSec: 600,
  fallbackTimeoutSec: 300,
};

const cloudFirstNames = new Set(["CEO", "CTO", "FoundingEngineer", "DeepseekWorker"]);
const localFirstNames = new Set(["CMO", "QAWorker", "UXDesigner", "UXDesigner 2"]);

function withoutPlaintextKeys(config) {
  const next = { ...(config ?? {}) };
  delete next.apiKey;
  delete next.fallbackApiKey;
  return next;
}

function nextRuntimeConfig(runtimeConfig) {
  const runtime = structuredClone(runtimeConfig ?? {});
  runtime.heartbeat = {
    ...(runtime.heartbeat ?? {}),
    maxConcurrentRuns: 1,
  };
  runtime.modelProfiles = {
    ...(runtime.modelProfiles ?? {}),
    cheap: {
      enabled: true,
      adapterConfig: { ...localRoute },
    },
  };
  return runtime;
}

const sql = postgres(databaseUrl, { max: 1 });
try {
  const companies = await sql`
    select id, name, issue_prefix
    from companies
    where issue_prefix = ${companyPrefix}
  `;
  if (companies.length !== 1) {
    throw new Error(`Expected one company with prefix ${companyPrefix}, found ${companies.length}.`);
  }
  const company = companies[0];
  const agents = await sql`
    select id, name, status, adapter_type, adapter_config, runtime_config
    from agents
    where company_id = ${company.id}
    order by name
  `;
  const selected = agents.filter((agent) => cloudFirstNames.has(agent.name) || localFirstNames.has(agent.name));
  const missing = [...cloudFirstNames, ...localFirstNames].filter(
    (name) => !selected.some((agent) => agent.name === name),
  );
  if (missing.length > 0) {
    throw new Error(`Missing expected HAHA agents: ${missing.join(", ")}`);
  }

  const preview = selected.map((agent) => ({
    agent: agent.name,
    primary: cloudFirstNames.has(agent.name) ? cloudRoute.model : localRoute.model,
    fallback: cloudFirstNames.has(agent.name) ? cloudRoute.fallbackModel : localRoute.fallbackModel,
    status: agent.status === "error" ? "idle" : agent.status,
  }));
  if (!apply) {
    console.log(JSON.stringify({ mode: "dry-run", company: company.name, changes: preview }, null, 2));
    process.exitCode = 2;
  } else {
    await sql.begin(async (transaction) => {
      for (const agent of selected) {
        const route = cloudFirstNames.has(agent.name) ? cloudRoute : localRoute;
        const adapterConfig = {
          ...withoutPlaintextKeys(agent.adapter_config),
          ...route,
        };
        const runtimeConfig = nextRuntimeConfig(agent.runtime_config);
        const nextStatus = agent.status === "error" ? "idle" : agent.status;
        await transaction`
          update agents
          set adapter_type = 'ollama_local',
              adapter_config = ${transaction.json(adapterConfig)},
              runtime_config = ${transaction.json(runtimeConfig)},
              status = ${nextStatus},
              pause_reason = case when ${nextStatus} = 'idle' then null else pause_reason end,
              updated_at = now()
          where id = ${agent.id} and company_id = ${company.id}
        `;
        await transaction`
          insert into activity_log (
            company_id, actor_type, actor_id, action, entity_type, entity_id, agent_id, details
          ) values (
            ${company.id}, 'system', 'codex:model-routing', 'agent.model_routing_updated',
            'agent', ${agent.id}, ${agent.id},
            ${transaction.json({
              primaryModel: route.model,
              primaryBaseUrl: route.baseUrl,
              fallbackModel: route.fallbackModel,
              fallbackBaseUrl: route.fallbackBaseUrl,
              cheapProfile: "bonsai_first",
              maxConcurrentRuns: 1,
              removedPlaintextCredentialFields: true,
            })}
          )
        `;
      }
    });
    console.log(JSON.stringify({ mode: "applied", company: company.name, changes: preview }, null, 2));
  }
} finally {
  await sql.end();
}
