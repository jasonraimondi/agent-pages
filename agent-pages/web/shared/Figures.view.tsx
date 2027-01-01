import type { FigureData } from './Figures.tsx';
import { Diff } from './messages.tsx';
import { Player } from './Player.tsx';

function Figure({ item, data }: { item: string; data: FigureData }) {
  const { caption } = data;
  if (data.kind === 'audio' || data.kind === 'video') {
    return (
      <figure className="player">
        <figcaption>{caption}</figcaption>
        <Player
          key={data.file.href}
          item={item}
          kind={data.kind}
          file={data.file}
          label={caption}
        />
      </figure>
    );
  }
  if (data.kind === 'picture') {
    const { picture } = data;
    // An image that gets a new address keeps the proportions of the old picture until the new one loads, so the key
    // gives it a new element.
    return (
      <figure className={data.tall ? 'picture tall' : 'picture'}>
        <figcaption>{caption}</figcaption>
        <a href={picture.href} target="_blank" rel="noreferrer" onClick={data.onClick}>
          <img
            key={picture.href}
            src={picture.href}
            alt={caption}
            width={picture.width}
            height={picture.height}
          />
        </a>
      </figure>
    );
  }
  if (data.kind === 'html') {
    // The file runs scripts of an agent, so it must not learn the address of this page, which holds the token.
    return (
      <figure className="file">
        <figcaption>{caption}</figcaption>
        <a
          href={data.file.href}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`Open in a new tab: ${caption}`}
        >
          Open in a new tab
        </a>
      </figure>
    );
  }
  if (data.kind === 'diff')
    return (
      <figure>
        <figcaption>
          {caption} <span className="sum">{data.summary}</span>
        </figcaption>
        <Diff rows={data.diff} />
      </figure>
    );
  return (
    <figure>
      <figcaption>{caption}</figcaption>
      {data.kind === 'error' ? (
        <div className="error">{data.error}</div>
      ) : (
        data.kind === 'code' && (
          <pre>
            {data.rows.map((row, key) => (
              <span key={key} className={row.hit ? 'ln hit' : 'ln'} data-n={row.n}>
                {row.text}
              </span>
            ))}
          </pre>
        )
      )}
    </figure>
  );
}

export function FiguresView({
  item,
  isPair,
  figures,
}: {
  item: string;
  isPair: boolean;
  figures: FigureData[];
}) {
  return (
    <div className={isPair ? 'figures pair' : 'figures'}>
      {figures.map((data, key) => (
        <Figure key={key} item={item} data={data} />
      ))}
    </div>
  );
}
