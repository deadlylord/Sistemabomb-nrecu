import React, { useMemo } from 'react';
import { renderSafeMarkdownHtml } from '../services/safeHtml';

interface MarkdownTextProps {
  content: string;
  className?: string;
}

export const MarkdownText: React.FC<MarkdownTextProps> = ({
  content,
  className = 'prose dark:prose-invert max-w-none text-sm leading-relaxed',
}) => {
  const htmlContent = useMemo(() => renderSafeMarkdownHtml(content), [content]);
  return <div className={className} dangerouslySetInnerHTML={{ __html: htmlContent }} />;
};

export default MarkdownText;
