'use strict';

// Minimal MTConnect XML reading with regular expressions, for the few observation types we use.

const TYPES = ['Execution', 'ControllerMode', 'PartCount', 'Program', 'ProgramComment'];

/** Agent query that returns only the data items above. */
const PATH =
  '//DataItem[@type="EXECUTION" or @type="CONTROLLER_MODE" or @type="PART_COUNT" or @type="PROGRAM" or @type="PROGRAM_COMMENT"]';

/** The response header, or null if the response is an MTConnectError (e.g. OUT_OF_RANGE). */
function parseHeader(xml) {
  const header = xml.match(/<Header\b([^>]*)>/)?.[1];
  const nextSequence = Number(attribute(header, 'nextSequence'));
  if (!nextSequence) return null;
  return {
    instanceId: attribute(header, 'instanceId'),
    nextSequence,
    lastSequence: Number(attribute(header, 'lastSequence')),
  };
}

/** All observations of TYPES, across devices, in the order they happened. */
function parseObservations(xml) {
  const observations = [];
  const deviceStreams = /<DeviceStream\b([^>]*)>([\s\S]*?)<\/DeviceStream>/g;
  const elements = new RegExp(`<(${TYPES.join('|')})\\b([^>]*?)(?:/>|>([^<]*)</\\1>)`, 'g');

  for (const [, deviceAttributes, deviceXml] of xml.matchAll(deviceStreams)) {
    const device = attribute(deviceAttributes, 'name');
    for (const [, type, attributes, text = ''] of deviceXml.matchAll(elements)) {
      observations.push({
        device,
        type,
        dataItemId: attribute(attributes, 'dataItemId'),
        subType: attribute(attributes, 'subType'),
        sequence: Number(attribute(attributes, 'sequence')),
        timestamp: attribute(attributes, 'timestamp'),
        value: decode(text.trim()),
      });
    }
  }
  return observations.sort((a, b) => a.sequence - b.sequence);
}

function attribute(attributes, name) {
  return attributes?.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1];
}

function decode(text) {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

module.exports = { PATH, parseHeader, parseObservations };
