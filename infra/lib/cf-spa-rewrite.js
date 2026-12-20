function handler(event) {
  var request = event.request;
  var uri = request.uri || '/';
  var lastSlash = uri.lastIndexOf('/');
  var lastSegment = lastSlash >= 0 ? uri.slice(lastSlash + 1) : uri;

  // Rewrite extensionless SPA routes (/c/..., /create, /sample, /) to /index.html
  if (!lastSegment.includes('.')) {
    request.uri = '/index.html';
  }

  return request;
}
