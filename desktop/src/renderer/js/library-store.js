// One shared copy of the track list for every screen.
// Screens listen for 'change' and redraw; anything that changes tracks
// (download finished, tag edit, delete) calls reload().

export class LibraryStore extends EventTarget {
  constructor(api) {
    super();
    this.api = api;
    this.tracks = [];
    this.loadError = null;
  }

  async reload() {
    const result = await this.api.listTracks();
    if (result.ok) {
      this.tracks = result.tracks;
      this.loadError = null;
    } else {
      this.loadError = result.error;
    }
    this.dispatchEvent(new CustomEvent('change'));
  }

  findById(trackId) {
    const match = this.tracks.find((track) => track.id === trackId);
    if (match === undefined) {
      return null;
    }
    return match;
  }
}
