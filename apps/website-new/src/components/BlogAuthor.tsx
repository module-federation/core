import styles from './BlogAuthor.module.scss';

export interface AuthorItem {
  name: string;
  github: string;
  avatar?: string;
}

export default function BlogAuthor({
  authors,
  date,
}: {
  authors: AuthorItem[];
  date: string;
}) {
  return (
    <div className={styles.metaBar}>
      <div className={styles.authorList}>
        {authors.map((author) => {
          const avatarUrl =
            author.avatar || `https://github.com/${author.github}.png?size=96`;
          const profileUrl = `https://github.com/${author.github}`;
          return (
            <a
              key={author.github}
              href={profileUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={styles.authorLink}
            >
              <img
                src={avatarUrl}
                alt={author.name}
                className={styles.avatar}
                loading="eager"
              />
              <span className={styles.authorName}>{author.name}</span>
            </a>
          );
        })}
      </div>
      <span className={styles.dot} aria-hidden="true">
        ·
      </span>
      <time className={styles.date}>{date}</time>
    </div>
  );
}
