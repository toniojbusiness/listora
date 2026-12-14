// The end of a sale's page: the sections other features hand over for a sale (the frame's
// `saleSections`; Money registers the split there), each under its own heading, in the frame's
// order, drawn with the sale's id. This page knows nothing of what they show and imports from
// no other feature's folder. A section that draws nothing for this sale (a split, for a sale
// with no client's item) is left out whole, heading and all (sales.css).
import { Section } from '../../design/index.ts';
import { useFeatures } from '../../frame/features.ts';

export function SaleSections({ saleId }: { readonly saleId: string }) {
  const { saleSections } = useFeatures();
  return (
    <>
      {saleSections.map(({ id, title, Component }) => (
        <div key={id} className="sales-handed">
          <Section title={title} id={id}>
            <div className="sales-handed-body">
              <Component saleId={saleId} />
            </div>
          </Section>
        </div>
      ))}
    </>
  );
}
