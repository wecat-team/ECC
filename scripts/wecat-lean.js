#!/usr/bin/env node
'use strict';

/**
 * Keep the plugin lean for Claude Code (branch vi-lean).
 *
 * Skills and commands outside the keep lists in config/wecat-lean.json get
 * `disable-model-invocation: true`: Claude no longer sees or picks them, the
 * user can still type /ecc:<name>. Agents have no such switch, so they stay
 * callable with a shorter description. The ecc-guide skill stays visible and
 * suggests hidden items from the index written to its references folder.
 *
 * Run again after each upstream merge. Anything new is hidden until it is
 * added to a keep list.
 *
 * Usage: node scripts/wecat-lean.js [--check]
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const FLAG = 'disable-model-invocation: true';
const INDEX = path.join('skills', 'ecc-guide', 'references', 'muc-luc.md');
const FRONTMATTER = /^---\n([\s\S]*?)\n---(?=\n|$)/;

function setHidden(text, hidden) {
  const match = text.match(FRONTMATTER);
  if (!match) throw new Error('missing frontmatter');
  const lines = match[1].split('\n').filter(line => !/^disable-model-invocation:/.test(line));
  if (hidden) lines.push(FLAG);
  return `---\n${lines.join('\n')}\n---${text.slice(match[0].length)}`;
}

function setDescription(text, description) {
  const match = text.match(FRONTMATTER);
  if (!match || !/^description:.*$/m.test(match[1])) throw new Error('missing description');
  const head = match[1].replace(/^description:.*$/m, () => `description: ${description}`);
  return `---\n${head}\n---${text.slice(match[0].length)}`;
}

function listItems(root) {
  const markdown = dir => fs.readdirSync(path.join(root, dir))
    .filter(file => file.endsWith('.md'))
    .map(file => ({ name: file.slice(0, -3), file: path.join(dir, file) }));
  const skills = fs.readdirSync(path.join(root, 'skills'))
    .map(name => ({ name, file: path.join('skills', name, 'SKILL.md') }))
    .filter(item => fs.existsSync(path.join(root, item.file)));
  return { skills, commands: markdown('commands'), agents: markdown('agents') };
}

function buildIndex(config, hidden) {
  const listed = new Set(Object.values(config.topics).flat());
  const topics = [...Object.entries(config.topics), ['Chưa xếp chủ đề', hidden.filter(name => !listed.has(name))]];
  const lines = ['# Mục lục skill và lệnh ECC đang ẩn', '', 'File do `scripts/wecat-lean.js` sinh ra, đừng sửa tay. Gọi bằng `/ecc:<tên>`.'];
  for (const [topic, names] of topics) {
    const present = names.filter(name => hidden.includes(name));
    if (present.length) lines.push('', `## ${topic}`, '', present.map(name => `\`${name}\``).join(', '));
  }
  return `${lines.join('\n')}\n`;
}

function run({ root = ROOT, check = false } = {}) {
  const config = JSON.parse(fs.readFileSync(path.join(root, 'config', 'wecat-lean.json'), 'utf8'));
  const items = listItems(root);
  const changed = [];
  const apply = (item, transform) => {
    const file = path.join(root, item.file);
    const before = fs.readFileSync(file, 'utf8');
    let after;
    try {
      after = transform(before);
    } catch (error) {
      throw new Error(`${item.file}: ${error.message}`);
    }
    if (after === before) return;
    changed.push(item.file);
    if (!check) fs.writeFileSync(file, after);
  };
  const requireKnown = (names, list, label) => {
    const known = new Set(list.map(item => item.name));
    const missing = names.filter(name => !known.has(name));
    if (missing.length) throw new Error(`config/wecat-lean.json: unknown ${label}: ${missing.join(', ')}`);
  };

  requireKnown(config.keepSkills, items.skills, 'skills');
  requireKnown(Object.keys(config.skillDescriptions), items.skills, 'skills');
  requireKnown(config.keepCommands, items.commands, 'commands');
  requireKnown(Object.keys(config.agentDescriptions), items.agents, 'agents');

  for (const item of items.skills) {
    const description = config.skillDescriptions[item.name];
    apply(item, text => {
      const next = setHidden(text, !config.keepSkills.includes(item.name));
      return description ? setDescription(next, description) : next;
    });
  }
  for (const item of items.commands) apply(item, text => setHidden(text, !config.keepCommands.includes(item.name)));
  for (const item of items.agents) {
    const description = config.agentDescriptions[item.name];
    if (description) apply(item, text => setDescription(text, description));
  }

  const visible = new Set([...config.keepSkills, ...config.keepCommands]);
  const hidden = [...new Set([...items.skills, ...items.commands].map(item => item.name))].filter(name => !visible.has(name)).sort();
  const index = buildIndex(config, hidden);
  const indexFile = path.join(root, INDEX);
  if (!fs.existsSync(indexFile) || fs.readFileSync(indexFile, 'utf8') !== index) {
    changed.push(INDEX);
    if (!check) {
      fs.mkdirSync(path.dirname(indexFile), { recursive: true });
      fs.writeFileSync(indexFile, index);
    }
  }
  const newAgents = items.agents.filter(item => !config.agentDescriptions[item.name]).map(item => item.name);
  return { changed, newAgents, config, items };
}

if (require.main === module) {
  const check = process.argv.includes('--check');
  try {
    const { changed, newAgents, config, items } = run({ check });
    console.log(`Skills kept ${config.keepSkills.length}/${items.skills.length}, commands kept ${config.keepCommands.length}/${items.commands.length}, agents ${items.agents.length}`);
    console.log(`${check ? 'Files out of date' : 'Files changed'}: ${changed.length}`);
    if (newAgents.length) console.log(`Agents with no entry in config/wecat-lean.json: ${newAgents.join(', ')}`);
    if (check && changed.length) process.exit(1);
  } catch (error) {
    console.error(`ERROR: ${error.message}`);
    process.exit(1);
  }
}

module.exports = { setHidden, setDescription, buildIndex, run };
