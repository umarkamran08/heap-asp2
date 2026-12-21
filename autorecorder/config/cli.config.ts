/**
 * CLI recordings: none for Agent Spec + Vue.
 *
 * The LangGraph and WayFlow pages say "Create the UI with `npx copilotkit@latest create`, or copy the Agent Spec
 * starter". Checked 2026-12-21 on CLI 5.1.0: the framework picker has 25 rows and none is Agent Spec, so `create`
 * cannot make the Agent Spec UI, and the page does not say which row to pick.
 * The owner decided on 2026-12-21 not to film CLI demos.
 * The exports stay because cli-capture.ts, cli-render.ts and core/doctor.ts import them.
 */
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type DistributionConfig } from '../core/cli/distribute';
import { defineCliFlows, defineCliVideos } from '../core/cli/flow';

/** Unused: no flow here scaffolds an app to copy. */
export const CLI_DISTRIBUTION: DistributionConfig = {
  source: join(tmpdir(), 'agent-spec-cli-unused'),
  targets: [],
  exclude: ['node_modules', '.next', '.git', '.turbo'],
  envFiles: [],
};

export const CLI_FLOWS = defineCliFlows([]);

export const REMEDIATED_FLOWS = new Set<string>([]);

export const PROVES_BROKEN = new Set<string>([]);

export const CLI_VIDEOS = defineCliVideos([]);
