import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readPredictions } from '@/modules/colony-setup/places.js';

describe('Ola Maps predictions', () => {
  it('keeps places with coordinates and splits name and address', () => {
    const hits = readPredictions({
      status: 'ok',
      predictions: [
        {
          description: 'Sushant Lok Phase 1, Sector 43, Gurugram, Haryana',
          structured_formatting: {
            main_text: 'Sushant Lok Phase 1',
            secondary_text: 'Sector 43, Gurugram, Haryana',
          },
          geometry: { location: { lat: 28.4595, lng: 77.0826 } },
        },
        {
          description: 'Gaur City, Greater Noida West',
          geometry: { location: { lat: '28.60', lng: '77.43' } },
        },
        { description: 'No coordinates here' },
        { description: 'Bad', geometry: { location: { lat: 200, lng: 77 } } },
      ],
    });
    assert.deepEqual(hits, [
      { name: 'Sushant Lok Phase 1', where: 'Sector 43, Gurugram, Haryana', lat: 28.4595, lng: 77.0826 },
      { name: 'Gaur City', where: 'Greater Noida West', lat: 28.6, lng: 77.43 },
    ]);
  });

  it('reads nothing from an unexpected answer', () => {
    assert.deepEqual(readPredictions(null), []);
    assert.deepEqual(readPredictions({ error: 'bad key' }), []);
  });
});
