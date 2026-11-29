'use client';
import { use } from 'react';
import { useAlbum } from '@/data/queries';
import { useTitle } from '@/lib/title';
import { Collection, PageError, PageSkeleton } from '@/components/Collection';
import { ShelfTile } from '@/components/Cards';
import { Icon } from '@/components/Icon';
import { useLibrary } from '@/player/library';

export default function AlbumPage({ params }: { params: Promise<{ id: string }> }) {
  const id = decodeURIComponent(use(params).id);
  const { data, isLoading, error, refetch } = useAlbum(id);
  useTitle(data?.title);
  const saved = useLibrary((s) => !!s.albums[id]);
  if (isLoading) return <PageSkeleton />;
  if (error || !data) return <PageError error={error} retry={() => refetch()} />;
  return (
    <>
      <Collection
        kind="Album"
        title={data.title}
        thumb={data.thumb}
        artists={data.artists}
        meta={[data.year, data.duration].filter(Boolean).join(' · ')}
        description={data.description}
        tracks={data.tracks}
        source={`album:${data.id}`}
        numbered
        actions={
          <button
            className={`icon-btn big${saved ? ' on' : ''}`}
            aria-label={saved ? 'Remove from library' : 'Add to library'}
            title={saved ? 'Remove from your library' : 'Save to your library'}
            onClick={() =>
              useLibrary.getState().toggleSaved({ kind: 'album', id: data.id, title: data.title, artists: data.artists, year: data.year, thumb: data.thumb })
            }
          >
            <Icon name={saved ? 'checkCircleFill' : 'plusCircle'} size={32} />
          </button>
        }
        extra={data.more.map((s, i) => (
          <ShelfTile key={s.title} shelf={s} />
        ))}
      />
    </>
  );
}
