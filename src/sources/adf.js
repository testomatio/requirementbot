/** Atlassian Document Format (Jira Cloud rich text) to markdown. */
export class Adf {
  static toMarkdown(value) {
    if (!value) return '';
    if (typeof value === 'string') return value;
    return new Adf().node(value).replace(/\n{3,}/g, '\n\n').trim();
  }

  node(node) {
    const inner = (sep = '') => (node.content || []).map((child) => this.node(child)).join(sep);
    switch (node.type) {
      case 'doc': return inner('\n\n');
      case 'paragraph': return inner();
      case 'text': return this.marks(node.text, node.marks);
      case 'hardBreak': return '\n';
      case 'heading': return `${'#'.repeat(Math.min((node.attrs?.level || 1) + 1, 6))} ${inner()}`;
      case 'bulletList': return (node.content || []).map((li) => `- ${this.node(li).replace(/\n/g, '\n  ')}`).join('\n');
      case 'orderedList': return (node.content || []).map((li, i) => `${i + 1}. ${this.node(li).replace(/\n/g, '\n   ')}`).join('\n');
      case 'listItem': return inner('\n');
      case 'codeBlock': return `\`\`\`${node.attrs?.language || ''}\n${inner()}\n\`\`\``;
      case 'blockquote': return inner('\n\n').split('\n').map((l) => `> ${l}`).join('\n');
      case 'rule': return '---';
      case 'mention': return node.attrs?.text || '@user';
      case 'emoji': return node.attrs?.text || '';
      case 'inlineCard': return node.attrs?.url || '';
      case 'table': return this.table(node);
      default: return inner(node.content?.some((c) => c.type === 'paragraph') ? '\n\n' : '');
    }
  }

  marks(text, list = []) {
    return list.reduce((t, m) => {
      if (m.type === 'strong') return `**${t}**`;
      if (m.type === 'em') return `*${t}*`;
      if (m.type === 'code') return `\`${t}\``;
      if (m.type === 'strike') return `~~${t}~~`;
      if (m.type === 'link') return `[${t}](${m.attrs?.href})`;
      return t;
    }, text);
  }

  table(node) {
    const rows = (node.content || []).map((row) => (row.content || []).map((cell) => this.node(cell).replace(/\n+/g, ' ').replace(/\|/g, '\\|')));
    if (!rows.length) return '';
    const [head, ...rest] = rows;
    return [`| ${head.join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`, ...rest.map((r) => `| ${r.join(' | ')} |`)].join('\n');
  }
}
