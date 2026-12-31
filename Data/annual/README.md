# Annual review snapshots

Store reviewed annual review JSON snapshots in this directory. Keep generated previews outside the repository. Export snapshots from a clean worktree with an identified source commit, then review the metrics, reporting window and provenance before adding them here. Use `--final` to close an annual review before the calendar year ends. This records an editorially final snapshot while retaining its explicit exclusive cutoff date.

The snapshot is source data for annual review presentations and generated figures. It is not copied directly into the public site until an author references it from presentation content. Generate figures with `dotnet fsi Scripts/Generate-AnnualFigures.fsx -- --year YYYY`.
