(function () {
  const ui = window.mytrackerUI;
  function overlay(message, icon = 'info', retry) {
    const state = document.getElementById('map-state');
    state.hidden = !message;
    if (message) {
      state.innerHTML = `<i data-lucide="${icon}"${icon === 'loader-circle' ? ' class="spin"' : ''}></i><span></span>`;
      state.querySelector('span').textContent = message;
      if (retry) {
        const button = document.createElement('button'); button.type = 'button'; button.className = 'icon-button'; button.setAttribute('aria-label', 'Retry track'); button.innerHTML = '<i data-lucide="refresh-cw"></i>';
        button.onclick = event => ui.withButton(event.currentTarget, retry);
        state.append(button);
      }
    }
    ui.icons?.(state);
  }

  function render(map, geometry, locations, makeMarker) {
    const styles = getComputedStyle(document.documentElement);
    const display = window.mytrackerMapGeometry.create(geometry, locations, map.getCenter().lng);
    const line = L.featureGroup(display.paths.map(coords => L.polyline(coords, { color: styles.getPropertyValue('--map-line').trim(), weight: 4, opacity: .88 }))).addTo(map);
    const points = L.layerGroup();
    const times = locations.map(({ properties }) => ui.formatTime(properties.tst ?? properties.time));
    const markers = locations.map((item, index) => makeMarker(item, index, locations.length - 1, styles, display.points[index], times[index]).addTo(points));
    points.addTo(map);
    keyboardMarkers(map, markers, times);
    return { line, points, display };
  }

  function keyboardMarkers(map, markers, times) {
    let selected = 0;
    const elements = markers.map(marker => marker.getElement());
    elements.forEach((element, index) => {
      if (!element) return;
      element.setAttribute('tabindex', index === 0 ? '0' : '-1');
      element.setAttribute('role', 'button');
      element.setAttribute('focusable', 'true');
      element.setAttribute('aria-label', `Location ${times[index]}, open details`);
      element.addEventListener('focus', () => {
        elements[selected]?.setAttribute('tabindex', '-1');
        selected = index;
        element.setAttribute('tabindex', '0');
      });
      element.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          event.stopPropagation();
          markers[index].openPopup();
          return;
        }
        const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
        if (!step) return;
        event.preventDefault();
        event.stopPropagation();
        const next = Math.max(0, Math.min(elements.length - 1, index + step));
        if (next !== index) {
          map.panInside(markers[next].getLatLng());
          elements[next]?.focus();
        }
      });
    });
  }

  window.mytrackerMapControls = { render, overlay };
})();
