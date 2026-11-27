/// <reference path="../pb_data/types.d.ts" />
migrate(
  (app) => {
    const collection = app.findCollectionByNameOrId("tracks");
    // detected musical key ({ tonic: 0-11, minor: bool }) and the playback
    // pitch shift in semitones the user picked for the track
    collection.fields.add(new Field({ name: "songKey", type: "json", maxSize: 200 }));
    collection.fields.add(new Field({ name: "pitch", type: "number", min: -12, max: 12, onlyInt: true }));
    app.save(collection);
  },
  (app) => {
    const collection = app.findCollectionByNameOrId("tracks");
    collection.fields.removeByName("songKey");
    collection.fields.removeByName("pitch");
    app.save(collection);
  },
);
