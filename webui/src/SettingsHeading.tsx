import type { ComponentProps, ReactNode } from 'react';
import { Help } from './Help';

export function SectionTitle({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="section-title">
      <h2>{title}</h2>
      {children}
    </div>
  );
}

type FieldHeadingProps = {
  as?: 'div' | 'summary' | 'legend';
  id?: string;
  topic: ComponentProps<typeof Help>['topic'];
  children: string;
};

export function FieldHeading({ as: Row = 'div', id, topic, children }: FieldHeadingProps) {
  return (
    <Row className="field-heading">
      <h3 id={id}>{children}</h3>
      <Help topic={topic} />
    </Row>
  );
}
